"use server";

import { refresh } from "next/cache";
import { track } from "@/lib/analytics";
import { chatModel } from "@/lib/chat";
import { investigate } from "@/lib/investigate";
import { customerSections } from "@/lib/knowledge-tools";
import { saveReport } from "@/lib/reports";
import { getRequest, updateRequestStatus } from "@/lib/requests";

// Bound to an id and a status by each button, so the form sends no fields.
// Both arguments still arrive from the client, and updateRequestStatus
// rejects any it doesn't know.
export async function setStatus(id: string, status: string): Promise<void> {
  const updated = await updateRequestStatus(id, status);
  if (!updated) return;

  await track("request_status_changed", {
    requestId: updated.id,
    team: updated.team,
    status: updated.status,
  });
  // refresh() reruns the page on the server, so it shows the new status.
  refresh();
}

// The request page allows 300 seconds (maxDuration), so the analyst stops
// at 270, leaving time to save the report.
const ANALYST_SECONDS = 270;

// Runs the research analyst on the request's title and details, and saves
// its report on the request. Anyone who can open the page can read the
// report, so the analyst reads the knowledge base's customer sections only,
// as the public web chat does, until sign-in arrives. The run's cost goes to
// the analytics event, which names the request, not a person.
export async function investigateRequest(id: string): Promise<void> {
  const request = await getRequest(id);
  if (!request) return;

  const question = request.details
    ? `${request.title}\n\n${request.details}`
    : request.title;
  const result = await investigate(
    question,
    { analyst: chatModel(), specialist: chatModel({ size: "small" }) },
    {
      sections: customerSections,
      limits: { analyst: { seconds: ANALYST_SECONDS } },
    },
  );
  await saveReport({
    requestId: request.id,
    report: result.report,
    findings: result.findings,
    dollars: result.total,
  });

  await track("request_investigated", {
    requestId: request.id,
    team: request.team,
    findings: result.findings.length,
    dollars: result.total,
  });
  refresh();
}
