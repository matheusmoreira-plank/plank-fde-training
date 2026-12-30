import { readConversation, webPerson } from "@/lib/history";
import { conversationResponse, errorResponse } from "./types";

// The caller's server copy of a conversation, which holds the turns taken
// on other channels (src/lib/history.ts). Someone else's is not found.
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/conversations/[id]">,
) {
  const { id } = await params;
  const person = await webPerson(request.headers);
  const messages = person ? await readConversation(id, person) : undefined;
  if (!messages) {
    return Response.json(
      errorResponse.parse({ error: "No such conversation." }),
      { status: 404 },
    );
  }
  return Response.json(conversationResponse.parse({ messages }));
}
