import {
  suppress,
  unsubscribePage,
  unsubscribeReady,
  verifyUnsubscribe,
} from "@/lib/outreach";
import { errorResponse, unsubscribeQuery, unsubscribeResponse } from "./types";

// A recipient's opt-out (Day 38). No session: the token is the proof, an
// HMAC of the address, so a forged one is refused.

function unavailable() {
  return Response.json(
    errorResponse.parse({
      error: "Unsubscribing isn't available right now. Try again later.",
      errors: {},
    }),
    { status: 503 },
  );
}

function refused() {
  return Response.json(
    errorResponse.parse({
      error: "This unsubscribe link isn't valid.",
      errors: { token: ["Use the link from the email itself."] },
    }),
    { status: 400 },
  );
}

function addressOf(request: Request): string | null {
  const query = unsubscribeQuery.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  return query.success ? verifyUnsubscribe(query.data.token) : null;
}

// The link's page: a button that sends the POST, so a scanner that only
// looks unsubscribes no one.
// It reads the request's address, so it runs per request.
export async function GET(request: Request) {
  if (!unsubscribeReady()) return unavailable();
  if (!addressOf(request)) return refused();
  return new Response(unsubscribePage(new URL(request.url)), {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  if (!unsubscribeReady()) return unavailable();
  const address = addressOf(request);
  if (!address) return refused();
  await suppress(address, "unsubscribed");
  return Response.json(unsubscribeResponse.parse({ unsubscribed: true }));
}
