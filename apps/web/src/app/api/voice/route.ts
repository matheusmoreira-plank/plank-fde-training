import { NoObjectGeneratedError } from "ai";
import { z } from "zod";
import { track } from "@/lib/analytics";
import { ChatSetupError, chatModel } from "@/lib/chat";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { VoiceFilingError, type VoiceTurnResult, voiceTurn } from "@/lib/voice";
import { errorResponse, voiceBody, voiceResponse } from "./types";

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

  const parsed = voiceBody.safeParse(body);
  if (!parsed.success) {
    return error(400, "Invalid call", z.flattenError(parsed.error).fieldErrors);
  }

  let result: VoiceTurnResult;
  try {
    result = await withTrace({ tenant: TENANTS.api, name: "voice" }, () =>
      voiceTurn(parsed.data.turns, chatModel({ size: "small" })),
    );
  } catch (cause) {
    if (cause instanceof ChatSetupError) return error(503, cause.message);
    // The model's line or triage wasn't readable, or its triage didn't make
    // a valid request: the model's fault, not the caller's.
    if (NoObjectGeneratedError.isInstance(cause)) {
      return error(502, "WorkBot's reply came back unreadable");
    }
    if (cause instanceof VoiceFilingError) return error(502, cause.message);
    throw cause;
  }

  // A call that filed a request counts in the funnel, with its channel.
  if (result.request) {
    await track("request_submitted", {
      requestId: result.request.id,
      team: result.request.team,
      priority: result.request.priority,
      channel: "voice",
    });
  }
  return Response.json(
    voiceResponse.parse({
      say: result.say,
      done: result.done,
      request: result.request ?? null,
    }),
    { status: result.request ? 201 : 200 },
  );
}
