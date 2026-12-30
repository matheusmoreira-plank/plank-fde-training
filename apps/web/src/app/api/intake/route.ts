import { NoObjectGeneratedError } from "ai";
import { z } from "zod";
import { track } from "@/lib/analytics";
import { ModelSetupError, modelFor } from "@/lib/routing";
import { intake } from "@/lib/intake";
import type { CreateRequestResult } from "@/lib/request-model";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import { errorResponse, intakeBody, intakeResponse } from "./types";
import { authorized } from "@/lib/auth";

function error(status: number, message: string, errors = {}) {
  return Response.json(errorResponse.parse({ error: message, errors }), {
    status,
  });
}

export async function POST(request: Request) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return error(400, "Body is not JSON");
  }

  const parsed = intakeBody.safeParse(body);
  if (!parsed.success) {
    return error(
      400,
      "Invalid intake message",
      z.flattenError(parsed.error).fieldErrors,
    );
  }

  // The small model triages; the reply's large model isn't needed here.
  let result: CreateRequestResult;
  try {
    result = await withTrace({ tenant: TENANTS.api, name: "intake" }, () =>
      intake(parsed.data.message, modelFor("triage")),
    );
  } catch (cause) {
    if (cause instanceof ModelSetupError) return error(503, cause.message);
    // The model's reply wasn't a whole triage, such as malformed or cut-off
    // JSON: the model's fault too.
    if (NoObjectGeneratedError.isInstance(cause)) {
      return error(502, "The triage came back unreadable");
    }
    throw cause;
  }
  // The model's triage didn't pass the request schema, such as a title over
  // 120 characters: the model's fault, not the sender's.
  if (!result.ok) {
    return error(502, "The triage didn't make a valid request", result.errors);
  }

  // The form's own event, with the channel, so the funnel counts API intake
  // alongside the form.
  const { request: created } = result;
  await track("request_submitted", {
    requestId: created.id,
    team: created.team,
    priority: created.priority,
    channel: "api",
  });
  return Response.json(intakeResponse.parse({ request: created }), {
    status: 201,
  });
}
