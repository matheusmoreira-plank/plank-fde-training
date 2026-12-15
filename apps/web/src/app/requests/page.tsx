import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestsTable } from "@/components/organisms/requests-table";
import { listRequests } from "@/lib/requests";

export const metadata: Metadata = {
  title: "Requests",
};

export default function RequestsPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Requests</h1>
        <Button asChild>
          <Link href="/requests/new">New request</Link>
        </Button>
      </div>
      {/* The list changes on every request, so it renders at request time
          and the static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading requests…</p>}
      >
        <RequestsList />
      </Suspense>
    </main>
  );
}

async function RequestsList() {
  const requests = await listRequests();
  return <RequestsTable requests={requests} />;
}
