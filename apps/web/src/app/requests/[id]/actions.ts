"use server";

import { actingAs } from "@/lib/acting";
import { requireUser } from "@/lib/auth";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { refresh } from "next/cache";
import { track } from "@/lib/analytics";
import { modelFor } from "@/lib/routing";
import { config } from "@/lib/config";
import { investigate } from "@/lib/investigate";
import { customerSections } from "@/lib/knowledge-tools";
import { getRecording, saveRecording } from "@/lib/recordings";
import { saveReport } from "@/lib/reports";
import { getRequest, updateRequestStatus } from "@/lib/requests";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";
import {
  askRecording,
  describeFrames,
  duration,
  extractFrames,
  frameInterval,
  summarize,
} from "@/lib/video";

// Bound to an id and a status by each button, so the form sends no fields.
// Both arguments still arrive from the client, and updateRequestStatus
// rejects any it doesn't know.
export async function setStatus(id: string, status: string): Promise<void> {
  await requireUser("agent");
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

// The request page allows 300 seconds (maxDuration), so the investigation
// stops at 270, leaving time to save the report.
const INVESTIGATION_SECONDS = 270;

// Runs the research analyst on the request's title and details, and saves
// its report on the request. Anyone who can open the page can read the
// report, so the analyst reads the knowledge base's customer sections only,
// as the public web chat does, until sign-in arrives. The run's cost goes to
// the analytics event, which names the request, not a person.
export async function investigateRequest(id: string): Promise<void> {
  const caller = await requireUser("agent");
  const request = await getRequest(id);
  if (!request) return;

  const question = request.details
    ? `${request.title}\n\n${request.details}`
    : request.title;
  const result = await withTrace(
    { tenant: TENANTS.admin, name: "requests/investigate" },
    // The analyst's tools act as the caller, whose role each checks.
    () =>
      actingAs(
        caller.role,
        () =>
          investigate(question, modelFor("research"), {
            sections: customerSections,
            limits: { seconds: INVESTIGATION_SECONDS },
          }),
        caller.id,
      ),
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

// What the upload form shows: nothing, or why the recording wasn't read.
export type AttachState = { error?: string };

function reason(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

// Reads an uploaded recording into frame notes and a timeline, and saves
// them on the request. The file goes to a temporary folder for ffmpeg, which
// the finally removes, so WorkBot keeps the notes and the timeline only. A
// 2-minute recording is 60 frames and 8 model calls, within the page's 300
// seconds.
export async function attachRecording(
  id: string,
  _state: AttachState,
  formData: FormData,
): Promise<AttachState> {
  await requireUser("agent");
  const request = await getRequest(id);
  if (!request) return { error: "This request is gone." };
  const file = formData.get("recording");
  if (!(file instanceof File) || file.size === 0) {
    return { error: "Choose a video to attach." };
  }
  if (!file.type.startsWith("video/")) {
    return { error: `${file.name} isn't a video.` };
  }
  if (file.size > config.uploadLimitBytes) {
    return {
      error: `${file.name} is over ${config.uploadLimitBytes / 1_000_000} MB, the most WorkBot reads here.`,
    };
  }
  // The name is the person's own text, kept to a single short line.
  const name =
    file.name
      .replace(/[\\/\r\n]+/g, " ")
      .trim()
      .slice(0, 200) || "Recording";

  const folder = await mkdtemp(join(tmpdir(), "workbot-recording-"));
  let seconds: number;
  try {
    // ffmpeg reads the format from the file, and the extension only helps.
    const path = join(
      folder,
      `recording${extname(file.name)
        .toLowerCase()
        .replace(/[^.a-z0-9]/g, "")
        .slice(0, 8)}`,
    );
    await writeFile(path, Buffer.from(await file.arrayBuffer()));
    const reader = modelFor("read");
    const summarizer = modelFor("summarize");
    seconds = await duration(path);
    const frames = await extractFrames(path, { every: frameInterval(seconds) });
    const { scenes, summary } = await withTrace(
      { tenant: TENANTS.admin, name: "requests/recording" },
      async () => {
        const scenes = await describeFrames(frames, reader);
        return {
          scenes,
          summary: await summarize(scenes, summarizer, { seconds }),
        };
      },
    );
    await saveRecording({
      requestId: request.id,
      name,
      seconds,
      scenes,
      summary,
    });
  } catch (cause) {
    return { error: `WorkBot couldn't read ${name}: ${reason(cause)}` };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  await track("recording_attached", {
    requestId: request.id,
    team: request.team,
    seconds: Math.round(seconds),
  });
  refresh();
  return {};
}

// What the question box shows: the last question and its answer, or why
// there is none.
export type QuestionState = {
  question?: string;
  answer?: string;
  error?: string;
};

// Answers a question about a recording from its stored frame notes, without
// the video.
export async function askAboutRecording(
  recordingId: string,
  _state: QuestionState,
  formData: FormData,
): Promise<QuestionState> {
  await requireUser("agent");
  const question = String(formData.get("question") ?? "").trim();
  if (!question) return { error: "Ask a question about the recording." };
  if (question.length > 500) {
    return { question, error: "Ask in at most 500 characters." };
  }
  const recording = await getRecording(recordingId);
  if (!recording) return { question, error: "This recording is gone." };
  try {
    const answer = await withTrace(
      { tenant: TENANTS.admin, name: "requests/recording-question" },
      () => askRecording(recording.scenes, question, modelFor("read")),
    );
    return { question, answer };
  } catch (cause) {
    return { question, error: `WorkBot couldn't answer: ${reason(cause)}` };
  }
}
