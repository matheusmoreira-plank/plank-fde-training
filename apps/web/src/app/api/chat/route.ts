import { z } from "zod";
import { actingAs } from "@/lib/acting";
import { userOf } from "@/lib/auth";
import { CHAT_RATE_LIMIT, chatPrompt, chatTools, streamChat } from "@/lib/chat";
import { toolsFor } from "@/lib/tools";
import { allow } from "@/lib/rate-limit";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { visitorId } from "@/lib/visitor";
import { chatBody, errorResponse } from "./types";

const TICKET_WRITES = new Set(["file_ticket", "comment_on_ticket"]);

// Seconds the function may run on Vercel, where a streamed reply counts
// against the limit and a tool loop on the large model can run long. With
// Fluid compute, 300 is both the default and the Hobby plan's ceiling, and a
// value set here wins over the project's default. A lower one, such as 60,
// would cut the limit rather than raise it.
export const maxDuration = 300;

function error(
  status: number,
  message: string,
  errors = {},
  headers?: HeadersInit,
) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
    headers,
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
  // A request without the visitor cookie, such as a curl, gets no memory,
  // and its model calls are charged to anonymous.
  // The system prompt's version comes from the tenant's bucket, so the same
  // visitor gets the same one, and the traces name it.
  // The signed-in caller's role picks the tools, and each tool checks it
  // again (src/lib/acting.ts); the public gets the customers' set. A
  // signed-in user's memory follows the user, a visitor's the browser.
  const caller = await userOf(request.headers);
  const role = caller?.role ?? "public";
  const visitor = caller ? caller.id : await visitorId();
  const tenant = visitor ?? TENANTS.anonymous;
  // Each visitor's messages are limited, and those without the cookie share
  // one bucket.
  const allowed = allow(`chat:${tenant}`, CHAT_RATE_LIMIT);
  if (!allowed.ok) {
    const seconds = Math.ceil(allowed.retryAfterMs / 1000);
    return error(
      429,
      `That's more messages than WorkBot answers at once: up to ${CHAT_RATE_LIMIT.limit} in a row, then one every ${CHAT_RATE_LIMIT.per / CHAT_RATE_LIMIT.limit / 1000} seconds. Try again in ${seconds} seconds.`,
      {},
      { "Retry-After": String(seconds) },
    );
  }
  const prompt = await chatPrompt(tenant);
  const result = await withTrace(
    { tenant, name: "chat", prompt: prompt.label },
    () =>
      actingAs(
        role,
        () =>
          streamChat(parsed.data.messages, {
            abortSignal: request.signal,
            // No ticket write: the web chat has no way yet to ask the person
            // before one, which every write needs.
            tools: chatTools(
              toolsFor(role).filter((tool) => !TICKET_WRITES.has(tool.name)),
            ),
            visitor,
            system: prompt.text,
          }),
        caller?.id,
      ),
  );
  if (!result.ok) return error(result.status, result.error);
  return result.response;
}
