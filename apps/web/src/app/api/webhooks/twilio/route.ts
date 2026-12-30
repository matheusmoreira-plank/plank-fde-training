import { receiveTwilioMessage } from "@/lib/twilio-webhook";
import { errorResponse } from "./types";

// Twilio's webhook for SMS and WhatsApp: a signed message, handed to the
// channel-reply workflow (src/lib/twilio-webhook.ts).
export async function POST(request: Request) {
  const result = await receiveTwilioMessage(
    await request.text(),
    request.headers.get("x-twilio-signature"),
  );
  if (result.status === 200) {
    return new Response(result.twiml, {
      headers: { "content-type": "text/xml" },
    });
  }
  if (result.status === 204) return new Response(null, { status: 204 });
  return Response.json(errorResponse.parse({ error: result.error }), {
    status: result.status,
  });
}
