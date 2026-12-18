import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestsFilters } from "@/components/organisms/requests-filters";
import { RequestsTable } from "@/components/organisms/requests-table";
import { filterRequests, requestFilters } from "@/lib/request-model";
import { listRequests } from "@/lib/requests";

export const metadata: Metadata = {
  title: "Requests",
};

export default function RequestsPage({ searchParams }: PageProps<"/requests">) {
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
