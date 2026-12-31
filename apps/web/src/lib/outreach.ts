import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Account } from "@/lib/accounts";
import { config } from "@/lib/config";
import { query } from "@/lib/db";

// Outreach within the rules (Day 38). A 3-email sequence to a company's
// general address, which stops at a reply or an unsubscribe; each message
// carries its sender, a postal address, and a signed one-click unsubscribe
// (RFC 8058) in its headers and its body, as CAN-SPAM requires, and no
// message can be made without them. Every send checks the suppressions
// first. Its one personal line is a fact the research found, with the page
// it came from. LinkedIn and Instagram get drafts per account, for a person
// to send: no account is automated, as their terms forbid. Nothing is sent
// yet: a sending domain's SPF, DKIM and DMARC records and a real sender
// come first (docs/growth.md).

export const SEQUENCE = [
  { step: 1, day: 0 },
  { step: 2, day: 4 },
  { step: 3, day: 10 },
] as const;
export type Step = (typeof SEQUENCE)[number]["step"];

export class OutreachNotConfigured extends Error {
  constructor(missing: string[]) {
    super(
      `Outreach needs ${missing.join(", ")} before any message is made: CAN-SPAM requires the sender, a postal address and a working opt-out in every message.`,
    );
    this.name = "OutreachNotConfigured";
  }
}

type Settings = {
  sender?: string;
  postalAddress?: string;
  secret?: string;
  appUrl: string;
};

// What outreach still needs before a message can be made: the sender,
// the postal address, the signing secret, and an HTTPS address of its own
// for the opt-out, as RFC 8058's one-click link must be one, and a
// recipient can't reach localhost.
export function outreachMissing(): string[] {
  return [
    !config.outreach.sender && "OUTREACH_SENDER",
    !config.outreach.postalAddress && "OUTREACH_POSTAL_ADDRESS",
    !config.outreach.unsubscribeSecret && "UNSUBSCRIBE_SECRET",
    !/^https:\/\/(?!localhost\b|127\.)/.test(config.appUrl) &&
      "APP_URL, at a public https:// address",
  ].filter((name): name is string => Boolean(name));
}

function settings(): Required<Settings> {
  const missing = outreachMissing();
  if (missing.length > 0) throw new OutreachNotConfigured(missing);
  return {
    sender: config.outreach.sender as string,
    postalAddress: config.outreach.postalAddress as string,
    secret: config.outreach.unsubscribeSecret as string,
    appUrl: config.appUrl,
  };
}

// Whether an unsubscribe link can be checked at all: without the secret,
// every link fails, which is the server's, not the link's.
export function unsubscribeReady(): boolean {
  return Boolean(config.outreach.unsubscribeSecret);
}

// The unsubscribe link's token: the address and its HMAC, so a link can't
// be forged for another address.
function signature(address: string, secret: string): Buffer {
  return createHmac("sha256", secret)
    .update(`unsubscribe:${address.toLowerCase()}`)
    .digest();
}

export function unsubscribeToken(address: string, secret: string): string {
  return `${Buffer.from(address.toLowerCase()).toString("base64url")}.${signature(address, secret).toString("base64url")}`;
}

// The unsubscribe link's page: one button that posts back to the same
// address, so a mail scanner that only looks unsubscribes no one.
export function unsubscribePage(link: URL): string {
  const action = `${link.pathname}${link.search}`.replace(/"/g, "&quot;");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Unsubscribe</title></head><body><main><h1>Stop these emails?</h1><form method="post" action="${action}"><input type="hidden" name="List-Unsubscribe" value="One-Click"><button type="submit">Unsubscribe</button></form></main></body></html>`;
}

// The address a token names, or null for one that is malformed or forged.
export function verifyUnsubscribe(
  token: string,
  secret: string | undefined = config.outreach.unsubscribeSecret,
): string | null {
  if (!secret) return null;
  const [encoded, mac] = token.split(".");
  if (!encoded || !mac) return null;
  const address = Buffer.from(encoded, "base64url").toString("utf8");
  if (!z.email().safeParse(address).success) return null;
  const expected = signature(address, secret);
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  return address;
}

// The one personal line: a fact the research found, with its page, so the
// message says only what is true and where it was read.
function hookOf(account: Account): string {
  const { locations, contractorCredit, onlineAccounts, delivery } =
    account.facts;
  if (locations && locations.value >= 2) {
    return `Your site lists ${locations.value} locations (${locations.evidence.url}), and requests and supplier invoices across yards are where a back office loses its afternoons.`;
  }
  if (contractorCredit?.value) {
    return `I read that you offer contractors trade credit (${contractorCredit.evidence.url}), which means credit applications, statements and supplier invoices to keep straight.`;
  }
  if (onlineAccounts?.value) {
    return `I saw that your customers can see their invoices online (${onlineAccounts.evidence.url}), so your paperwork is already digital, which is where WorkBot starts.`;
  }
  if (delivery?.value) {
    return `I read that you deliver to job sites (${delivery.evidence.url}), and each delivery is a request someone has to route.`;
  }
  return `I read about ${account.name} at ${account.website}.`;
}

const BODIES: Record<
  Step,
  (account: Account) => { subject: string; text: string }
> = {
  1: (account) => ({
    subject: `Supplier invoices at ${account.name}`,
    text: [
      "Hello,",
      hookOf(account),
      "WorkBot reads supplier invoices from PDFs and photos into records, holds the doubtful ones for a person to check, and sends each request to the team that owns it.",
      "Would a 20-minute look at it with your office manager be useful? A reply to this address reaches me.",
    ].join("\n\n"),
  }),
  2: (account) => ({
    subject: `Re: Supplier invoices at ${account.name}`,
    text: [
      "Hello again,",
      "The short version of how the invoice reading works, with where to check each claim: https://github.com/matheusmoreira-plank/plank-fde-training/blob/main/docs/documents.md",
      "If it's not the right time, a one-word reply tells me, and I'll stop.",
    ].join("\n\n"),
  }),
  3: (account) => ({
    subject: `Closing the loop, ${account.name}`,
    text: [
      "Hello,",
      "This is my last note on this. If WorkBot would help your back office later, a reply to this address still reaches me.",
    ].join("\n\n"),
  }),
};

export type Message = {
  to: string;
  from: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
};

// The message for one step to one company's address: the sender, the
// postal address and the opt-out in every one, or none at all.
export function messageFor(account: Account, step: Step, to: string): Message {
  const { sender, postalAddress, secret, appUrl } = settings();
  const link = `${appUrl}/api/unsubscribe?token=${unsubscribeToken(to, secret)}`;
  const { subject, text } = BODIES[step](account);
  return {
    to,
    from: sender,
    subject,
    text: [
      text,
      `--\n${sender}\n${postalAddress}`,
      `You're getting this because ${account.name}'s address is published on its website. To get no more: ${link}`,
    ].join("\n\n"),
    headers: {
      "List-Unsubscribe": `<${link}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export type Thread = {
  address: string;
  startedAt: Date;
  // How many of the sequence's emails have gone.
  sent: number;
  repliedAt: Date | null;
};

// The step due now, or null: none after a reply or the last step, none for
// a suppressed address, and none before its day.
export function nextStep(
  thread: Thread,
  now: Date,
  suppressed: boolean,
): Step | null {
  if (suppressed || thread.repliedAt) return null;
  const next = SEQUENCE[thread.sent];
  if (!next) return null;
  const due = thread.startedAt.getTime() + next.day * 24 * 60 * 60 * 1000;
  return now.getTime() >= due ? next.step : null;
}

export async function suppress(
  address: string,
  reason: "unsubscribed" | "bounced" | "complained",
): Promise<void> {
  // An address is suppressed per customer, as its rows are kept apart:
  // the check reads this customer's rows alone, so another customer's
  // suppression of the same address never hides this one.
  await query(
    `insert into suppressions (address, reason)
     select $1, $2
     where not exists (select 1 from suppressions where address = $1)`,
    [address.toLowerCase(), reason],
  );
}

export async function isSuppressed(address: string): Promise<boolean> {
  const rows = await query(`select 1 from suppressions where address = $1`, [
    address.toLowerCase(),
  ]);
  return rows.length > 0;
}

// What is due for one thread, checked against the suppressions first, as
// every send must be.
export async function dueFor(
  thread: Thread,
  now = new Date(),
): Promise<Step | null> {
  return nextStep(thread, now, await isSuppressed(thread.address));
}

// The messages for a person to send on LinkedIn and Instagram, from the
// same evidence: drafts, never sent by WorkBot, as automating either
// platform's personal accounts breaks its terms.
export function socialDrafts(account: Account): {
  linkedin: string;
  instagram: string;
} {
  const hook = hookOf(account);
  return {
    linkedin: `Hi, ${hook} WorkBot reads supplier invoices into records and routes each request to the team that owns it. Would a short look be useful for your office?`,
    instagram: `Hi ${account.name}! ${hook} We built WorkBot for back offices like yours. Happy to share a 2-minute look if it's useful.`,
  };
}
