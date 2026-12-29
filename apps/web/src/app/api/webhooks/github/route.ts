import { receiveDelivery } from "@/lib/github-webhook";
import { deliveryResponse, errorResponse } from "./types";

// GitHub's webhook: each change to an issue, signed (src/lib/github-webhook.ts).
export async function POST(request: Request) {
  const result = await receiveDelivery({
    body: new Uint8Array(await request.arrayBuffer()),
    signature: request.headers.get("x-hub-signature-256"),
    event: request.headers.get("x-github-event"),
    id: request.headers.get("x-github-delivery"),
  });
  if (result.status === 204) return new Response(null, { status: 204 });
  if (result.status === 200) {
    return Response.json(deliveryResponse.parse(result.body));
  }
  return Response.json(errorResponse.parse(result.body), {
    status: result.status,
  });
}
