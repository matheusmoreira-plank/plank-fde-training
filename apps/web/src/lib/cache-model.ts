import { z } from "zod";

// What a read of the cache (src/lib/cache.ts) found: an entry young enough
// to serve, a stale one served while a refresh replaces it, or nothing it
// could serve, so the read waited for the fetch.
export const CACHE_OUTCOMES = ["hit", "stale", "miss"] as const;
export type CacheOutcome = (typeof CACHE_OUTCOMES)[number];

// The source of read_url's pages (src/lib/tools.ts), whose keys are it, a
// colon and the address, so /admin/tickets sums the page cache's reads.
export const PAGE_SOURCE = "page";

// The cache's reads over the last day: how many, how each ended, and the
// median age of what the hits and stale reads served, in seconds, or null
// when none came from the cache.
export const cacheSummary = z.object({
  reads: z.number().int().nonnegative(),
  hits: z.number().int().nonnegative(),
  stale: z.number().int().nonnegative(),
  misses: z.number().int().nonnegative(),
  medianAge: z.number().nonnegative().nullable(),
});
export type CacheSummary = z.infer<typeof cacheSummary>;
