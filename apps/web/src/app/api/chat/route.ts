import { z } from "zod";
import { streamChat } from "@/lib/chat";
import { chatBody, errorResponse } from "./types";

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
  const result = await streamChat(parsed.data.messages, {
    abortSignal: request.signal,
  });
  if (!result.ok) return error(result.status, result.error);
  return result.response;
}
