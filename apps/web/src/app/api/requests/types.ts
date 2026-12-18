import { z } from "zod";
import { requestInput, workRequest } from "@/lib/request-model";

// The contract of /api/requests. Clients validate responses against these
// schemas, and the tests parse every response through them.

export const createRequestBody = requestInput;
export type CreateRequestBody = z.input<typeof createRequestBody>;

export const listRequestsResponse = z.object({
  requests: z.array(workRequest),
});
export type ListRequestsResponse = z.infer<typeof listRequestsResponse>;

export const createRequestResponse = z.object({ request: workRequest });
export type CreateRequestResponse = z.infer<typeof createRequestResponse>;

export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
export type ErrorResponse = z.infer<typeof errorResponse>;
