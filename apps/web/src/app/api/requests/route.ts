import { createRequest, listRequests } from "@/lib/requests";
import {
  createRequestResponse,
  errorResponse,
  listRequestsResponse,
} from "./types";

export async function GET() {
  const requests = await listRequests();
  return Response.json(listRequestsResponse.parse({ requests }));
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      errorResponse.parse({ error: "Body is not JSON", errors: {} }),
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
