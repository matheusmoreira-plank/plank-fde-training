import { Guarded } from "@/lib/guard";
import { Suspense } from "react";
import type { Metadata } from "next";
import { FileUpload } from "@/components/molecules/file-upload";
import { RequestForm } from "@/components/organisms/request-form";
import { Track } from "@/lib/analytics";
import { config } from "@/lib/config";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  TEAM_LABELS,
  TEAMS,
} from "@/lib/request-model";
import { submitDocument, submitRequest } from "@/app/requests/actions";

export const metadata: Metadata = {
  title: "New request",
};

// The time limit for the page's Server Actions too: filing a document is 2
// model calls, with the PDF or the image in each.
export const maxDuration = 120;

function NewRequestPage() {
  const teams = TEAMS.map((team) => ({
    value: team,
    label: TEAM_LABELS[team],
  }));
  const priorities = PRIORITIES.map((priority) => ({
    value: priority,
    label: PRIORITY_LABELS[priority],
  }));

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">New request</h1>
        <p className="text-muted-foreground">
          Tell a team what you need. It shows up on the requests list as soon as
          you file it.
        </p>
      </div>
      <RequestForm
        action={submitRequest}
        teams={teams}
        priorities={priorities}
      />
      <section
        aria-labelledby="from-a-document"
        className="flex flex-wrap items-start justify-between gap-4 border-t pt-6"
      >
        <div className="flex max-w-sm flex-col gap-1">
          <h2
            id="from-a-document"
            className="text-lg font-semibold tracking-tight"
          >
            Or file it from a document
          </h2>
          <p className="text-sm text-muted-foreground">
            An invoice, an email, a letter or form, a job posting or a
            contract, as a PDF, an image or a Word file. WorkBot reads it,
            files a request for the team that owns it, and marks the fields to
            check.
          </p>
        </div>
        <FileUpload
          action={submitDocument}
          name="document"
          accept=".pdf,.docx,image/png,image/jpeg,image/webp"
          label="File it from a document"
          busy="Reading the document…"
          limitBytes={config.uploadLimitBytes}
        />
      </section>
      <Track event="request_form_viewed" />
    </main>
  );
}

// Only for a agent or above, signed in (src/lib/guard.tsx).
export default function GuardedNewRequestPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="agent" path="/requests/new">
        <NewRequestPage />
      </Guarded>
    </Suspense>
  );
}
