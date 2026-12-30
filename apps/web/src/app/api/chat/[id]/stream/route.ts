import { UI_MESSAGE_STREAM_HEADERS } from "ai";
import { webPerson } from "@/lib/history";
import { replay, replyUnderWay } from "@/lib/resumable";

// A reply cut off by a reload, replayed for the page that asks on load
// (useChat's resume): only the caller's own conversation's.
export async function GET(
  request: Request,
  { params }: RouteContext<"/api/chat/[id]/stream">,
) {
  const { id } = await params;
  const person = await webPerson(request.headers);
  const stream = person ? await replyUnderWay(`${person}:${id}`) : undefined;
  if (!stream) return new Response(null, { status: 204 });
  return new Response(replay(stream).pipeThrough(new TextEncoderStream()), {
    headers: UI_MESSAGE_STREAM_HEADERS,
  });
}
