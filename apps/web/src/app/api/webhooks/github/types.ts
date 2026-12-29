import { z } from "zod";

// The contract of /api/webhooks/github: GitHub posts an issues event,
// signed with the webhook's secret in X-Hub-Signature-256, named in
// X-GitHub-Event. The body is read as bytes, as the signature covers them,
// and then as githubDelivery (src/lib/github-webhook.ts). The response
// names the ticket and whether its row changed, or was dropped; another
// event or repository gets 204 with no body.

export { githubDelivery as deliveryBody } from "@/lib/github-webhook";

export const deliveryResponse = z.union([
  z.object({ ticket: z.string().min(1), changed: z.boolean() }),
  z.object({ ticket: z.string().min(1), deleted: z.boolean() }),
]);
export type DeliveryResponse = z.infer<typeof deliveryResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
