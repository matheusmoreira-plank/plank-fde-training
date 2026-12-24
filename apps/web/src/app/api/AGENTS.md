# API routes

- A route is a folder, `api/<name>/`, holding `route.ts` (one exported function per method), `types.ts` (Zod schemas for every request and response) and `route.test.ts` (one test per method, plus one with invalid input).
- The schemas in `types.ts` are the contract. Parse every input through them, and every response before it leaves.
- Status codes: 200 for a read, 201 for a create, 400 for invalid input or a body that isn't JSON (with the field errors), 404 for a missing resource, 409 for a conflict, and 429 past a rate limit (`src/lib/rate-limit.ts`), with a `Retry-After` header in seconds.
- Handlers call `src/lib` and hold no logic of their own. Read configuration through `@/lib/config`, never `process.env`.
- Cache Components is on, so a `GET` that reads no request data is prerendered. Call `await connection()` when it must run per request.
- The one exception is `api/inngest/route.ts`, Inngest's serve route: the SDK's `serve` writes its handlers and their contract, which the engine calls to sync and run the functions in `src/inngest/`. Its test checks what it serves, and no `types.ts` goes beside it.
