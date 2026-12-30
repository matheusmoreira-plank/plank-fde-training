import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/molecules/action-button";
import { FiledAt } from "@/components/molecules/filed-at";
import { CopyFreshness } from "@/components/organisms/copy-freshness";
import { TicketsTable } from "@/components/organisms/tickets-table";
import { reconcileNow, syncNow } from "@/app/admin/tickets/actions";
import { cacheSummary } from "@/lib/cache";
import { PAGE_SOURCE } from "@/lib/cache-model";
import { githubEnabled, githubRepository } from "@/lib/github";
import { sourceOf, ticketsView } from "@/lib/tickets";
import { WORKBOT } from "@/lib/unified";

export const metadata: Metadata = { title: "Tickets" };

function TicketsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tickets</h1>
        <p className="text-sm text-muted-foreground">
          The copy of the customer&apos;s ticketing system that WorkBot
          searches, in one shape whatever the system: pulled from GitHub&apos;s
          MCP server every 15 minutes, pushed by its webhook as each issue
          changes, and reconciled every night against every issue GitHub lists.
          The last card is the cache of the web pages WorkBot reads.
        </p>
      </div>
      {/* Each pull changes the copy, so it renders at request time and the
          static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the tickets…</p>}
      >
        <Tickets />
      </Suspense>
    </>
  );
}

async function Tickets() {
  const repository = githubRepository();
  // The configured system's tickets and WorkBot's requests, or, with no
  // system, every source's.
  const sources = repository ? [sourceOf(repository), WORKBOT] : undefined;
  // The table and the copy's cards from one statement, so a write between
  // them can't make them disagree; the page cache's card from its own.
  const [{ tickets, total, syncs, freshness }, cache] = await Promise.all([
    ticketsView({
      sources,
      freshness: repository ? sourceOf(repository) : undefined,
    }),
    cacheSummary(PAGE_SOURCE),
  ]);
  return (
    <>
      <section
        aria-labelledby="the-copy"
        className="flex flex-wrap items-start justify-between gap-4 rounded-xl border p-4"
      >
        <div className="flex flex-col gap-1">
          <h2 id="the-copy" className="font-medium">
            {repository
              ? `${repository.owner}/${repository.repo}`
              : "No ticketing system"}
          </h2>
          {/* The last pull shows whatever the configuration, so a copy that
              can't be refreshed still says how old it is: with no system
              configured, each source's, as the table lists them all. */}
          {syncs.length === 0 && (
            <p className="text-sm text-muted-foreground">Not pulled yet.</p>
          )}
          {syncs.map((sync) => (
            <p key={sync.source} className="text-sm text-muted-foreground">
              {!repository && `${sync.source}: `}
              Last pulled <FiledAt createdAt={sync.pulledAt} /> UTC, with{" "}
              {sync.pulled} {sync.pulled === 1 ? "change" : "changes"}.
              {!sync.complete &&
                " The copy is still filling: the pull stopped at its page or time limit, and the next reads on."}
            </p>
          ))}
          {!githubEnabled() && (
            <p className="text-sm text-muted-foreground">
              Set GITHUB_TOKEN and GITHUB_REPO to connect one; the copy below is
              what was pulled before.
            </p>
          )}
        </div>
        {githubEnabled() && (
          <div className="flex flex-wrap gap-2">
            <ActionButton action={syncNow} label="Sync now" busy="Pulling…" />
            <ActionButton
              action={reconcileNow}
              label="Reconcile now"
              busy="Reading every issue…"
            />
          </div>
        )}
      </section>
      <CopyFreshness freshness={freshness} cache={cache} />
      <TicketsTable tickets={tickets} total={total} />
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedTicketsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/tickets">
        <TicketsPage />
      </Guarded>
    </Suspense>
  );
}
