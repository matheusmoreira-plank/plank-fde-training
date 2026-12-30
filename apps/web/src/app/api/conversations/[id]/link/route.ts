import { connection } from "next/server";
import { linkInvite } from "@/lib/channels";
import { isConversationId, webPerson } from "@/lib/history";
import { errorResponse, linkResponse } from "../types";

// A one-time code that carries this conversation to WhatsApp, SMS or Slack:
// sent from there as "link <code>" within 10 minutes (src/lib/channels.ts).
export async function POST(
  request: Request,
  { params }: RouteContext<"/api/conversations/[id]/link">,
) {
  await connection();
  const { id } = await params;
  if (!isConversationId(id)) {
    return Response.json(
      errorResponse.parse({ error: "Not a conversation." }),
      {
        status: 400,
      },
    );
  }
  const person = await webPerson(request.headers);
  if (!person) {
    return Response.json(
      errorResponse.parse({
        error:
          "WorkBot needs its cookie to link a conversation: reload the page.",
      }),
      { status: 401 },
    );
  }
  return Response.json(linkResponse.parse(await linkInvite(person, id)), {
    status: 201,
  });
}
