import { io } from "next/cache";
import { z } from "zod";
import {
  requestInput,
  workRequest,
  type CreateRequestResult,
  type WorkRequest,
} from "@/lib/request-model";

// The request store. The model (schemas, constants, labels) lives in
// src/lib/request-model.ts.

// Next.js bundles each route on its own, so a module-level array would give
// one list per route. globalThis holds a single list per server process. A
// restart loses it, which the database fixes on Day 5.
const store = globalThis as typeof globalThis & {
  __workbotRequests?: WorkRequest[];
};

function requests(): WorkRequest[] {
  return (store.__workbotRequests ??= []);
}

export async function createRequest(
  input: unknown,
): Promise<CreateRequestResult> {
  const parsed = requestInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }

  // The id and time are request-time values, so they must not be captured
  // during prerendering.
  await io();
  const request: WorkRequest = {
    ...parsed.data,
    id: crypto.randomUUID(),
    status: "open",
    createdAt: new Date().toISOString(),
  };
  requests().push(request);
  return { ok: true, request };
}

export async function listRequests(): Promise<WorkRequest[]> {
  // The list changes between requests, so a page that reads it renders at
  // request time, inside a Suspense boundary.
  await io();
  return [...requests()].reverse();
}

// An id that isn't a UUID can't name a request, so it's not found either.
export async function getRequest(id: string): Promise<WorkRequest | undefined> {
  // A request can be filed or changed between requests, so it's read at
  // request time, like the list.
  await io();
  if (!workRequest.shape.id.safeParse(id).success) return undefined;
  return requests().find((request) => request.id === id);
}

// Both values come from the client, so an id that isn't a UUID, an id no
// request has, or a status outside STATUSES returns undefined and changes
// nothing.
export async function updateRequestStatus(
  id: string,
  status: string,
): Promise<WorkRequest | undefined> {
  const parsed = workRequest
    .pick({ id: true, status: true })
    .safeParse({ id, status });
  if (!parsed.success) return undefined;

  const request = requests().find((r) => r.id === parsed.data.id);
  if (!request) return undefined;
  request.status = parsed.data.status;
  return request;
}
