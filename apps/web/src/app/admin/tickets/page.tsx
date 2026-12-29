import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/molecules/action-button";
import { FiledAt } from "@/components/molecules/filed-at";
import { TicketsTable } from "@/components/organisms/tickets-table";
import { syncNow } from "@/app/admin/tickets/actions";
import { githubEnabled, githubRepository } from "@/lib/github";
import {
  countTickets,
  lastSync,
  lastSyncs,
  listTickets,
  sourceOf,
} from "@/lib/tickets";

export const metadata: Metadata = { title: "Tickets" };

export default function TicketsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Tickets</h1>
        <p className="text-sm text-muted-foreground">
          The copy of the customer&apos;s ticketing system that WorkBot
          searches, pulled from GitHub&apos;s MCP server every 15 minutes, in
          one shape whatever the system.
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
  // The configured system's tickets, or, with none, every source's.
  const source = repository ? sourceOf(repository) : undefined;
  const [tickets, total, syncs] = await Promise.all([
    listTickets({ source }),
    countTickets({ source }),
    source
      ? lastSync(source).then((sync) => (sync ? [sync] : []))
      : lastSyncs(),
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
          <ActionButton action={syncNow} label="Sync now" busy="Pulling…" />
        )}
      </section>
      <TicketsTable tickets={tickets} total={total} />
    </>
  );
}
