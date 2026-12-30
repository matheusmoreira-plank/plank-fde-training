import { authorized } from "@/lib/auth";
import { getItem } from "@/lib/inbox";
import { documentState as stateOf } from "@/lib/inbox-state";
import { documentState, errorResponse } from "./types";

// A document's state, for the sender who sent it, or an admin: received
// and being read, waiting for a reviewer, filed with its request, or
// failed with why. Another sender's is not found.
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/documents/[id]">,
) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  const { id } = await params;
  const item = await getItem(id);
  if (!item || (item.uploader !== caller.id && caller.role !== "admin")) {
    return Response.json(
      errorResponse.parse({ error: "No such document.", errors: {} }),
      { status: 404 },
    );
  }
  return Response.json(documentState.parse(stateOf(item)));
}
