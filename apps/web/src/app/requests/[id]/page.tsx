import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestDetail } from "@/components/organisms/request-detail";
import { getRequest } from "@/lib/requests";

export async function generateMetadata({
  params,
}: PageProps<"/requests/[id]">): Promise<Metadata> {
  const request = await getRequest((await params).id);
  if (!request) notFound();
  return { title: request.title };
}

export default function RequestPage({ params }: PageProps<"/requests/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2.5">
          <Link href="/requests">
            <span aria-hidden="true">←</span> Requests
          </Link>
        </Button>
      </div>
      {/* The id and the request are known only at request time, so the
          static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading request…</p>}
      >
        <Request params={params} />
      </Suspense>
    </main>
  );
}

async function Request({
  params,
}: Pick<PageProps<"/requests/[id]">, "params">) {
  const request = await getRequest((await params).id);
  if (!request) notFound();
  return <RequestDetail request={request} />;
}
