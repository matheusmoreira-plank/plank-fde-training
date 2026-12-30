# API routes

- A route is a folder, `api/<name>/`, holding `route.ts` (one exported function per method), `types.ts` (Zod schemas for every request and response) and `route.test.ts` (one test per method, plus one with invalid input).
- The schemas in `types.ts` are the contract. Parse every input through them, and every response before it leaves.
- Status codes: 200 for a read, 201 for a create, 202 for a document kept for a reviewer rather than filed, as an invoice the rules flag (`/api/documents`), 400 for invalid input or a body that isn't JSON (with the field errors), 404 for a missing resource, 409 for a conflict, as such an invoice sent as text or a page, which the inbox can't hold, 429 past a rate limit (`src/lib/rate-limit.ts`), with a `Retry-After` header in seconds, and 503 when what the route needs isn't configured, such as a model key. A webhook (`api/webhooks/<vendor>/`) answers 401 to a delivery whose signature doesn't match its body, checked on the raw bytes before any parse, and 204, with no body, to one it has nothing to do with.
- Handlers call `src/lib` and hold no logic of their own. Read configuration through `@/lib/config`, never `process.env`.
- Cache Components is on, so a `GET` that reads no request data is prerendered. Call `await connection()` when it must run per request.
- The one exception is `api/inngest/route.ts`, Inngest's serve route: the SDK's `serve` writes its handlers and their contract, which the engine calls to sync and run the functions in `src/inngest/`. Its test checks what it serves, and no `types.ts` goes beside it.
