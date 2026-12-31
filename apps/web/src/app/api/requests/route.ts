import { createRequest, listRequests } from "@/lib/requests";
import {
  createRequestResponse,
  errorResponse,
  listRequestsResponse,
} from "./types";
import { authorized } from "@/lib/auth";

const LIST_LIMIT = 100;

export async function GET(request: Request) {
  const caller = await authorized(request, "viewer");
  if (caller instanceof Response) return caller;
  // The newest 100: a list of every row grew with the table, to 1.5 MB a
  // call, and took the API's throughput down with it (docs/isolation.md).
  const requests = await listRequests({ limit: LIST_LIMIT });
  return Response.json(listRequestsResponse.parse({ requests }));
}

export async function POST(request: Request) {
  const caller = await authorized(request, "agent");
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      errorResponse.parse({ error: "Body is not JSON", errors: {} }),
      { status: 400 },
    );
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return Response.json(
      errorResponse.parse({
        error: "Invalid request",
        errors: { body: ["Send a JSON object."] },
      }),
      { status: 400 },
    );
  }

  const result = await createRequest(body);
  if (!result.ok) {
    return Response.json(
      errorResponse.parse({ error: "Invalid request", errors: result.errors }),
      { status: 400 },
    );
  }

  return Response.json(
    createRequestResponse.parse({ request: result.request }),
    { status: 201 },
  );
}
