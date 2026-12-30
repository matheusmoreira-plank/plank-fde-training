import { z } from "zod";
import { streamPage } from "@/lib/generate";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { errorResponse, generateBody } from "./types";
import { authorized } from "@/lib/auth";

// Seconds the function may run on Vercel, as on /api/chat: a large page on
// the large model streams for a minute or more.
export const maxDuration = 300;

function error(status: number, message: string, errors = {}) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
  });
}

export async function POST(request: Request) {
  const caller = await authorized(request, "viewer");
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Body is not JSON");
  }

  const parsed = generateBody.safeParse(body);
  if (!parsed.success) {
    return error(
      400,
      "Invalid page request",
      z.flattenError(parsed.error).fieldErrors,
    );
  }

  // Leaving the page aborts the request, which stops the model too.
  const result = await withTrace(
    { tenant: TENANTS.api, name: "generate" },
    () => streamPage(parsed.data, { abortSignal: request.signal }),
  );
  if (!result.ok) return error(result.status, result.error);
  return result.response;
}
