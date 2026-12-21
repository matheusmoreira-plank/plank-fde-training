import { z } from "zod";
import { streamChat } from "@/lib/chat";
import { visitorId } from "@/lib/visitor";
import { chatBody, errorResponse } from "./types";

// Seconds the function may run on Vercel, where a streamed reply counts
// against the limit and a tool loop on the large model can run long. With
// Fluid compute, 300 is both the default and the Hobby plan's ceiling, and a
// value set here wins over the project's default. A lower one, such as 60,
// would cut the limit rather than raise it.
export const maxDuration = 300;

function error(status: number, message: string, errors = {}) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
  });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Body is not JSON");
  }

  const parsed = chatBody.safeParse(body);
  if (!parsed.success) {
    return error(
      400,
      "Invalid chat request",
      z.flattenError(parsed.error).fieldErrors,
    );
  }

  // Closing the page aborts the request, which stops the model too.
  // A request without the visitor cookie, such as a curl, gets no memory.
  const result = await streamChat(parsed.data.messages, {
    abortSignal: request.signal,
    visitor: await visitorId(),
  });
  if (!result.ok) return error(result.status, result.error);
  return result.response;
}
