import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestsTable } from "@/components/organisms/requests-table";
import { StatusCounts } from "@/components/organisms/status-counts";
import { countByStatus } from "@/lib/request-model";
import { listRequests } from "@/lib/requests";

export const metadata: Metadata = {
  // The admin layout's title template applies to its child pages, not to
  // this page in the same segment, so the title names the section itself.
  title: "Admin overview",
};

function AdminOverviewPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      {/* Counts and the latest requests change on every request, so they
          render at request time and the static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading overview…</p>}
      >
        <Overview />
      </Suspense>
    </>
  );
}

async function Overview() {
  const requests = await listRequests();

  return (
    <>
      <StatusCounts counts={countByStatus(requests)} />
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-medium">Latest requests</h2>
          <Button asChild variant="outline" size="sm">
            <Link href="/requests">All requests</Link>
          </Button>
        </div>
        <RequestsTable requests={requests.slice(0, 5)} showFiledAt={false} />
      </section>
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedAdminOverviewPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin">
        <AdminOverviewPage />
      </Guarded>
    </Suspense>
  );
}
