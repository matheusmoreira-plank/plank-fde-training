import { z } from "zod";
import {
  requestInput,
  TEAM_LABELS,
  workRequest,
  type RequestFieldErrors,
} from "@/lib/request-model";

// Filing a request from a generated page's form, in the browser. The page
// shows the outcome, which submit_request writes to /submission.

export type Submission = {
  // "filing" while the request is on its way, so a second press waits.
  status: "filing" | "filed" | "invalid" | "failed";
  message: string;
  requestId?: string;
};

// The form's values as the model bound them: null or "" where a field is
// empty. Empty is left out, so the schema's defaults and messages apply.
function present(value: unknown): unknown {
  return value === null || value === "" ? undefined : value;
}

function describeErrors(errors: RequestFieldErrors): string {
  return Object.values(errors).flat().join(" ") || "Check the form.";
}

const created = z.object({ request: workRequest });
const rejected = z.object({
  errors: z.record(z.string(), z.array(z.string())),
});

// Checks the values with the request schema first, so a missing title or
// team is answered on the page at once, then posts them to /api/requests,
// which checks them again.
export async function fileRequest(
  values: Record<string, unknown>,
  post: typeof fetch = fetch,
): Promise<Submission> {
  const parsed = requestInput.safeParse({
    title: present(values.title),
    details: present(values.details),
    team: present(values.team),
    priority: present(values.priority),
  });
  if (!parsed.success) {
    return {
      status: "invalid",
      message: describeErrors(z.flattenError(parsed.error).fieldErrors),
    };
  }

  let response: Response;
  try {
    response = await post("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed.data),
    });
  } catch {
    return {
      status: "failed",
      message: "WorkBot couldn't reach the server. Try again in a moment.",
    };
  }

  const body: unknown = await response.json().catch(() => null);
  const filed = response.status === 201 ? created.safeParse(body) : null;
  if (filed?.success) {
    const { id, title, team } = filed.data.request;
    return {
      status: "filed",
      message: `Filed "${title}" for ${TEAM_LABELS[team]}. It's on the requests list.`,
      requestId: id,
    };
  }
  const invalid = response.status === 400 ? rejected.safeParse(body) : null;
  if (invalid?.success) {
    return { status: "invalid", message: describeErrors(invalid.data.errors) };
  }
  return {
    status: "failed",
    message: "The request couldn't be filed. Try again in a moment.",
  };
}
