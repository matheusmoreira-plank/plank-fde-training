import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestsFilters } from "@/components/organisms/requests-filters";
import { RequestsTable } from "@/components/organisms/requests-table";
import { trackView } from "@/lib/analytics";
import { filterRequests, requestFilters } from "@/lib/request-model";
import { listRequests } from "@/lib/requests";

export const metadata: Metadata = {
  title: "Requests",
};

function RequestsPage({ searchParams }: PageProps<"/requests">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Requests</h1>
        <Button asChild>
          <Link href="/requests/new">New request</Link>
        </Button>
      </div>
      {/* The list changes on every request and the filters come from the
          query string, so both render at request time and the static shell
          holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading requests…</p>}
      >
        <RequestsList searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function RequestsList({
  searchParams,
}: Pick<PageProps<"/requests">, "searchParams">) {
  const [requests, query] = await Promise.all([listRequests(), searchParams]);
  const filters = requestFilters.parse(query);
  const shown = filterRequests(requests, filters);
  // The filters are named teamFilter and statusFilter, because team and
  // status on the other events describe one request.
  await trackView("request_list_viewed", {
    shown: shown.length,
    ...(filters.team && { teamFilter: filters.team }),
    ...(filters.status && { statusFilter: filters.status }),
  });

  return (
    <>
      <RequestsFilters filters={filters} />
      <RequestsTable
        requests={shown}
        filtered={shown.length < requests.length}
      />
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedRequestsPage(props: PageProps<"/requests">) {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/requests">
        <RequestsPage {...props} />
      </Guarded>
    </Suspense>
  );
}
