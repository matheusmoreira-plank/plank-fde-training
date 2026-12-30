import { receiveTwilioStatus } from "@/lib/twilio-webhook";
import { errorResponse } from "./types";

// Twilio's status callback: its word on each message WorkBot sent
// (src/lib/twilio-webhook.ts).
export async function POST(request: Request) {
  const result = await receiveTwilioStatus(
    await request.text(),
    request.headers.get("x-twilio-signature"),
  );
  if (result.status === 204 || result.status === 200) {
    return new Response(null, { status: 204 });
  }
  return Response.json(errorResponse.parse({ error: result.error }), {
    status: result.status,
  });
}
