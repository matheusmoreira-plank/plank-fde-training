import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { config } from "@/lib/config";
import { githubEnabled, githubRepository, type Repository } from "@/lib/github";
import { dropTicket, upsertTickets } from "@/lib/tickets";
import { fromIssue, githubIssue, sourceOf } from "@/lib/unified";

// GitHub's webhook, the copy's push path beside the pull and the nightly
// reconciliation (src/lib/tickets.ts): GitHub posts each change to an
// issue, signed with the webhook's secret, to /api/webhooks/github. A
// delivery replaces the issue's row through the same mapping a pull uses,
// so a delivery and a listing of one issue make one row, and the version
// check makes a replayed delivery change nothing and an older one lose to
// the row. Each change is logged with its lag, how long after the issue
// changed it landed.

// An issues event as GitHub delivers it: the action, the issue and its
// repository; the rest, such as the sender, is left to raw.
export const githubDelivery = z.looseObject({
  action: z.string().min(1),
  issue: z.unknown(),
  repository: z.looseObject({ full_name: z.string().min(1) }),
});

// What the webhook needs: the secret GitHub signs with, and the repository
// whose copy it keeps, while the ticketing system is on, a token and a
// repository being both needed: with it off, a delivery changes nothing,
// as the copy stays as it was pulled.
export type WebhookSettings = {
  secret: string | undefined;
  repository: Repository | undefined;
};

export function webhookSettings(): WebhookSettings {
  return {
    secret: config.githubWebhookSecret,
    repository: githubEnabled() ? githubRepository() : undefined,
  };
}

// Whether a delivery's X-Hub-Signature-256 is "sha256=" and the body's
// HMAC-SHA256 under the secret, in hex, compared in constant time, so the
// comparison's time says nothing of how much matched.
export function signedBy(
  body: Uint8Array,
  signature: string | null,
  secret: string,
): boolean {
  // Exactly 64 hex digits, as Buffer's hex decoding stops silently at a
  // character it can't read, or drops an odd last digit.
  if (!signature || !SIGNATURE.test(signature)) return false;
  const given = Buffer.from(signature.slice("sha256=".length), "hex");
  const expected = createHmac("sha256", secret).update(body).digest();
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// A signature as GitHub writes it: sha256= and the HMAC in hex.
const SIGNATURE = /^sha256=[0-9a-f]{64}$/i;

// The signature GitHub would send for a body, as the live test signs a copy
// of a real issue.
export function signatureOf(body: Uint8Array | string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export type DeliveryResult =
  | { status: 200; body: { ticket: string; changed: boolean } }
  | { status: 200; body: { ticket: string; deleted: boolean } }
  | { status: 204 }
  | {
      status: 400 | 401 | 503;
      body: { error: string; errors: Record<string, string[]> };
    };

// A parse's errors by field, each field that has any.
function fieldErrors(error: z.ZodError): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(z.flattenError(error).fieldErrors).filter(
      (entry): entry is [string, string[]] => Array.isArray(entry[1]),
    ),
  );
}

const refused = (
  status: 400 | 401 | 503,
  error: string,
  errors: Record<string, string[]> = {},
): DeliveryResult => ({ status, body: { error, errors } });

// A delivery, from its raw bytes, as the signature covers them, and its
// X-Hub-Signature-256 and X-GitHub-Event headers. A wrong signature is
// 401; another event, as ping, or another repository, or none configured,
// is 204, nothing to do; a body that isn't JSON or holds no issue is 400.
// A deleted issue's row is dropped, and so is a transferred one's, which
// left the repository; any other action replaces the row.
export async function receiveDelivery(
  delivery: {
    body: Uint8Array;
    signature: string | null;
    event: string | null;
  },
  settings: WebhookSettings = webhookSettings(),
): Promise<DeliveryResult> {
  if (!settings.secret) {
    return refused(
      503,
      "No webhook secret is configured: set GITHUB_WEBHOOK_SECRET.",
    );
  }
  if (!signedBy(delivery.body, delivery.signature, settings.secret)) {
    return refused(401, "The signature doesn't match the body.");
  }
  if (delivery.event !== "issues") return { status: 204 };
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(delivery.body));
  } catch {
    return refused(400, "The body isn't JSON.");
  }
  const parsed = githubDelivery.safeParse(json);
  if (!parsed.success) {
    return refused(
      400,
      "The body isn't an issues event.",
      fieldErrors(parsed.error),
    );
  }
  const { repository } = settings;
  if (
    !repository ||
    parsed.data.repository.full_name.toLowerCase() !==
      `${repository.owner}/${repository.repo}`.toLowerCase()
  ) {
    return { status: 204 };
  }
  const issue = githubIssue.safeParse(parsed.data.issue);
  if (!issue.success) {
    return refused(
      400,
      "The body's issue isn't an issue.",
      fieldErrors(issue.error),
    );
  }
  const ticket = `#${issue.data.number}`;
  if (
    parsed.data.action === "deleted" ||
    parsed.data.action === "transferred"
  ) {
    const deleted = await dropTicket(
      sourceOf(repository),
      String(issue.data.number),
      { body: issue.data.body, updatedAt: issue.data.updated_at },
    );
    return { status: 200, body: { ticket, deleted } };
  }
  const changed = await upsertTickets(
    [fromIssue(repository, issue.data, parsed.data.issue)],
    { path: "webhook" },
  );
  return { status: 200, body: { ticket, changed: changed > 0 } };
}
