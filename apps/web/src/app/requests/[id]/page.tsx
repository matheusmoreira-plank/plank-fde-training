import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/atoms/button";
import { RequestDetail } from "@/components/organisms/request-detail";
import { RequestDocuments } from "@/components/organisms/request-documents";
import { RequestRecordings } from "@/components/organisms/request-recordings";
import { RequestResearch } from "@/components/organisms/request-research";
import { StatusActions } from "@/components/organisms/status-actions";
import { trackView } from "@/lib/analytics";
import { config } from "@/lib/config";
import { listDocuments } from "@/lib/document-store";
import { listRecordings } from "@/lib/recordings";
import { latestReport } from "@/lib/reports";
import { getRequest } from "@/lib/requests";
import {
  askAboutRecording,
  attachRecording,
  investigateRequest,
  setStatus,
} from "@/app/requests/[id]/actions";

// The time limit for the page's Server Actions too: Investigate runs the
// research analyst, and a recording is read frame by frame, which each take
// up to a few minutes.
export const maxDuration = 300;

export async function generateMetadata({
  params,
}: PageProps<"/requests/[id]">): Promise<Metadata> {
  const request = await getRequest((await params).id);
  if (!request) notFound();
  return { title: request.title };
}

function RequestPage({ params }: PageProps<"/requests/[id]">) {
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
  const { id } = await params;
  const [request, report, recordings, documents] = await Promise.all([
    getRequest(id),
    latestReport(id),
    listRecordings(id),
    listDocuments(id),
  ]);
  if (!request) notFound();
  await trackView("request_viewed", {
    requestId: request.id,
    team: request.team,
    status: request.status,
  });
  return (
    <>
      <RequestDetail request={request} />
      {/* Only a request filed from a document has its record to show. */}
      {documents.length > 0 && <RequestDocuments documents={documents} />}
      <StatusActions
        id={request.id}
        status={request.status}
        action={setStatus}
      />
      <RequestResearch
        report={report}
        action={investigateRequest.bind(null, request.id)}
      />
      <RequestRecordings
        recordings={recordings}
        attach={attachRecording.bind(null, request.id)}
        ask={askAboutRecording}
        limitBytes={config.uploadLimitBytes}
      />
    </>
  );
}

// Only for a viewer or above, signed in (src/lib/guard.tsx).
export default function GuardedRequestPage(props: PageProps<"/requests/[id]">) {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/requests">
        <RequestPage {...props} />
      </Guarded>
    </Suspense>
  );
}
