import type { Metadata } from "next";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { ActionButton } from "@/components/molecules/action-button";
import { deliverNow, sendBackLetter } from "@/app/admin/jobs/actions";
import { currentUser } from "@/lib/auth";
import { permits } from "@/lib/auth-model";
import { listDeadLetters } from "@/lib/dead-letters";
import { consumerPositions } from "@/lib/events";
import { Guarded } from "@/lib/guard";
import { plainReason } from "@/lib/failure-reasons";

export const metadata: Metadata = { title: "Jobs" };

const at = (iso: string | null) =>
  iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "never";

function JobsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Jobs</h1>
        <p className="text-sm text-muted-foreground">
          The work that gave up: a run whose retries were spent, or one that
          failed at once on an error no retry fixes, and an event a consumer
          failed 3 times. An admin sends each back once, after fixing or
          accepting its cause (docs/execution.md).
        </p>
      </div>
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the jobs…</p>}
      >
        <Consumers />
        <Letters />
      </Suspense>
    </>
  );
}

async function Consumers() {
  const positions = await consumerPositions();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="consumers">
      <div className="flex items-center justify-between gap-3">
        <h2 id="consumers" className="text-lg font-semibold tracking-tight">
          Event consumers
        </h2>
        <ActionButton
          action={deliverNow}
          label="Deliver now"
          busy="Starting…"
        />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Consumer</TableHead>
            <TableHead>Position</TableHead>
            <TableHead>Behind</TableHead>
            <TableHead>Moved</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {positions.map((each) => (
            <TableRow key={each.consumer}>
              <TableCell>{each.consumer}</TableCell>
              <TableCell className="font-mono">{each.position}</TableCell>
              <TableCell>{each.behind}</TableCell>
              <TableCell>{at(each.updatedAt)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

// A reason in words for a document's run alone: a channel's or a
// consumer's error isn't about a file.
function reasonOf(letter: { source: string; error: string }) {
  return letter.source === "document-approval"
    ? plainReason(letter.error)
    : undefined;
}

async function Letters() {
  const [{ outstanding, sentBack }, user] = await Promise.all([
    listDeadLetters(),
    currentUser(),
  ]);
  const letters = [...outstanding, ...sentBack];
  const admin = user ? permits(user.role, "admin") : false;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="letters">
      <h2 id="letters" className="text-lg font-semibold tracking-tight">
        Dead letters
      </h2>
      {letters.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing has given up.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead>Owner</TableHead>
              <TableHead>Why</TableHead>
              <TableHead>When</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {letters.map((letter) => (
              <TableRow key={letter.id}>
                <TableCell className="text-xs">
                  <span className="font-mono">{letter.source}</span>
                  {letter.document && (
                    <p className="font-medium break-words">{letter.document}</p>
                  )}
                </TableCell>
                <TableCell className="text-xs">
                  {letter.ownerName ?? (
                    <span className="font-mono">
                      {letter.owner ?? "unknown"}
                    </span>
                  )}
                </TableCell>
                <TableCell className="max-w-80 text-xs break-words">
                  {reasonOf(letter) ?? letter.error}
                  {reasonOf(letter) && (
                    <p className="text-muted-foreground">{letter.error}</p>
                  )}
                </TableCell>
                <TableCell>{at(letter.createdAt)}</TableCell>
                <TableCell>
                  {letter.sentBackAt ? (
                    <span className="text-xs text-muted-foreground">
                      Sent back {at(letter.sentBackAt)}
                      {letter.sentBackBy ? ` by ${letter.sentBackBy}` : ""}
                    </span>
                  ) : admin ? (
                    <ActionButton
                      action={sendBackLetter.bind(null, letter.id)}
                      label="Send back"
                      busy="Sending…"
                    />
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

// For an agent, signed in; sending back takes an admin.
export default function GuardedJobsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="agent" path="/admin/jobs">
        <JobsPage />
      </Guarded>
    </Suspense>
  );
}
