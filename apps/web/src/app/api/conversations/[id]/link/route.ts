import { connection } from "next/server";
import { linkInvite } from "@/lib/channels";
import { conversationOwner, isConversationId, webPerson } from "@/lib/history";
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
  // A conversation kept for someone else, as one a browser held from
  // before its visitor signed in, can't be carried on by this person.
  const owner = await conversationOwner(id);
  if (owner && owner !== person) {
    return Response.json(
      errorResponse.parse({
        error:
          "This conversation belongs to someone else: start a new one to continue on your phone.",
      }),
      { status: 409 },
    );
  }
  return Response.json(linkResponse.parse(await linkInvite(person, id)), {
    status: 201,
  });
}
