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
import { MAX_SCORE } from "@/lib/accounts";
import { Guarded } from "@/lib/guard";
import { growthSummary } from "@/lib/growth";

export const metadata: Metadata = { title: "Growth" };

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

function GrowthPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Growth</h1>
        <p className="text-sm text-muted-foreground">
          Whether the answer engines cite WorkBot for the buyer questions, asked
          every Monday; the target list, scored by its criteria; and outreach,
          its replies and its meetings (docs/growth.md).
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Loading…</p>}>
        <Growth />
      </Suspense>
    </>
  );
}

async function Growth() {
  const { runs, latest, accounts, outreach } = await growthSummary();
  return (
    <>
      <section className="flex flex-col gap-2" aria-labelledby="citations">
        <h2 id="citations" className="text-lg font-semibold tracking-tight">
          Citations
        </h2>
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No run yet: pnpm aeo, or the Monday job.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>When</TableHead>
                <TableHead>WorkBot cited</TableHead>
                <TableHead>Failed</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => (
                <TableRow key={run.run}>
                  <TableCell className="font-mono text-xs">{run.run}</TableCell>
                  <TableCell>{run.at.replace("T", " ")}</TableCell>
                  <TableCell>
                    {run.cited} of {run.asked}
                  </TableCell>
                  <TableCell>{run.failed}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {latest.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Question</TableHead>
                <TableHead>Form</TableHead>
                <TableHead>Cited instead</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {latest.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="max-w-72 whitespace-normal">
                    {row.question}
                  </TableCell>
                  <TableCell>{row.form}</TableCell>
                  <TableCell className="max-w-96 whitespace-normal text-xs">
                    {row.error
                      ? `Failed: ${row.error}`
                      : row.ours
                        ? "WorkBot is among the sources"
                        : [...new Set(row.sources.map((s) => hostOf(s.url)))]
                            .slice(0, 5)
                            .join(", ") || "No sources"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="accounts">
        <h2 id="accounts" className="text-lg font-semibold tracking-tight">
          Target list
        </h2>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Account</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Score</TableHead>
              <TableHead>Review</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map(({ account, qualifies, score }) => (
              <TableRow key={account.id}>
                <TableCell>
                  <a
                    href={account.website}
                    className="underline-offset-4 hover:underline"
                  >
                    {account.name}
                  </a>
                </TableCell>
                <TableCell>{account.state}</TableCell>
                <TableCell>
                  {qualifies ? `${score} of ${MAX_SCORE}` : "Doesn't qualify"}
                </TableCell>
                <TableCell className="max-w-72 whitespace-normal text-xs">
                  {account.review
                    ? account.review.kept
                      ? "Kept"
                      : `Held back: ${account.review.reason}`
                    : "Not reviewed"}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="outreach">
        <h2 id="outreach" className="text-lg font-semibold tracking-tight">
          Outreach
        </h2>
        <p className="text-sm">
          {outreach.configured
            ? "Ready to send once the sending domain's SPF, DKIM and DMARC records are in place."
            : "Not configured: no message is made without a sender, a postal address and the unsubscribe secret."}{" "}
          Sent {outreach.sent}, replies {outreach.replies}, meetings{" "}
          {outreach.meetings}, unsubscribed or suppressed {outreach.suppressed}.
        </p>
      </section>
    </>
  );
}

// For an agent, signed in.
export default function GuardedGrowthPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="agent" path="/admin/growth">
        <GrowthPage />
      </Guarded>
    </Suspense>
  );
}
