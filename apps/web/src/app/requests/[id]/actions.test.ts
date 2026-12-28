import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { refresh } from "next/cache";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  askAboutRecording,
  attachRecording,
  investigateRequest,
  setStatus,
} from "@/app/requests/[id]/actions";
import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { investigate } from "@/lib/investigate";
import { listRecordings, saveRecording } from "@/lib/recordings";
import { latestReport } from "@/lib/reports";
import { createRequest, getRequest, listRequests } from "@/lib/requests";
import {
  askRecording,
  describeFrames,
  duration,
  extractFrames,
  summarize,
} from "@/lib/video";

// refresh() only works inside a Server Action that Next.js runs. The
// queries still need the real io().
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

async function filed() {
  const result = await createRequest({ title: "Refund", team: "finance" });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

// track() posts to PostHog after a real response, which a test doesn't have.
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

// The analyst's own tests script its models; here it stands in whole, on
// models named by size: research is the large one's task.
vi.mock("@/lib/routing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/routing")>()),
  modelFor: vi.fn((task: string) =>
    task === "research" ? "large-model" : "small-model",
  ),
}));
vi.mock("@/lib/investigate", () => ({ investigate: vi.fn() }));

// The video pipeline has its own tests on ffmpeg and a scripted model; here
// it stands in, and records the file it was given.
vi.mock("@/lib/video", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/video")>()),
  duration: vi.fn(),
  extractFrames: vi.fn(),
  describeFrames: vi.fn(),
  summarize: vi.fn(),
  askRecording: vi.fn(),
}));

const scenes = [
  { at: 0, text: "A badge reader by a door." },
  { at: 2, text: "Its screen reads CARD REJECTED." },
];

const source = "policies/customer-refunds#Refund approval limits";

beforeEach(async () => {
  await query("delete from requests");
  vi.mocked(refresh).mockReset();
  vi.mocked(track).mockClear();
  vi.mocked(investigate).mockReset();
  vi.mocked(investigate).mockResolvedValue({
    report: `Yes: up to $500, any support agent. [${source}]`,
    findings: [{ text: "Any support agent can approve up to $500.", source }],
    log: [],
    cost: { analyst: 0.01, knowledge: 0.002, web: 0 },
    total: 0.012,
    stopped: "answered",
  });
});

describe("setStatus", () => {
  test("updates the status, then refreshes the page", async () => {
    const { id } = await filed();
    // The read starts when refresh() runs, so it sees what was saved by then.
    let atRefresh: ReturnType<typeof getRequest> | undefined;
    vi.mocked(refresh).mockImplementation(() => {
      atRefresh = getRequest(id);
    });

    await setStatus(id, "done");

    expect(refresh).toHaveBeenCalledOnce();
    expect((await atRefresh)?.status).toBe("done");
    expect(track).toHaveBeenCalledExactlyOnceWith("request_status_changed", {
      requestId: id,
      team: "finance",
      status: "done",
    });
  });

  test.each([
    ["an unknown id", () => crypto.randomUUID(), "done"],
    ["an unknown status", (id: string) => id, "archived"],
  ])("doesn't refresh or change anything for %s", async (_, pickId, status) => {
    const request = await filed();

    await setStatus(pickId(request.id), status);

    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
    expect((await listRequests())[0].status).toBe("open");
  });
});

describe("investigateRequest", () => {
  test("runs the analyst on the request, saves its report, then refreshes the page", async () => {
    const created = await createRequest({
      title: "Refund of $250",
      details: "Can I approve it alone?",
      team: "support",
    });
    if (!created.ok) throw new Error("The request was not filed.");
    const { id } = created.request;
    let atRefresh: ReturnType<typeof latestReport> | undefined;
    vi.mocked(refresh).mockImplementation(() => {
      atRefresh = latestReport(id);
    });

    await investigateRequest(id);

    // The customer sections only, and time left under the page's 300
    // seconds to save the report.
    expect(investigate).toHaveBeenCalledExactlyOnceWith(
      "Refund of $250\n\nCan I approve it alone?",
      { analyst: "large-model", specialist: "small-model" },
      { sections: ["faq", "policies"], limits: { analyst: { seconds: 270 } } },
    );
    expect(refresh).toHaveBeenCalledOnce();
    expect(await atRefresh).toMatchObject({
      requestId: id,
      report: `Yes: up to $500, any support agent. [${source}]`,
      findings: [{ text: "Any support agent can approve up to $500.", source }],
      dollars: 0.012,
    });
    expect(track).toHaveBeenCalledExactlyOnceWith("request_investigated", {
      requestId: id,
      team: "support",
      findings: 1,
      dollars: 0.012,
    });
  });

  test("asks the title alone for a request with no details", async () => {
    const { id } = await filed();

    await investigateRequest(id);

    expect(vi.mocked(investigate).mock.calls[0][0]).toBe("Refund");
  });

  test("doesn't run for an id no request has", async () => {
    await investigateRequest(crypto.randomUUID());

    expect(investigate).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });
});

function upload(name: string, type: string, bytes = "fake video bytes") {
  const form = new FormData();
  form.set("recording", new File([bytes], name, { type }));
  return form;
}

describe("attachRecording", () => {
  beforeEach(() => {
    vi.mocked(duration).mockReset().mockResolvedValue(4.5);
    vi.mocked(extractFrames)
      .mockReset()
      .mockResolvedValue([
        { at: 0, png: new Uint8Array([1]) },
        { at: 2, png: new Uint8Array([2]) },
      ]);
    vi.mocked(describeFrames).mockReset().mockResolvedValue(scenes);
    vi.mocked(summarize)
      .mockReset()
      .mockResolvedValue("0:00-0:04.5: A badge reader rejects a card.");
  });

  test("reads the recording, saves its notes and timeline, then refreshes the page", async () => {
    const { id } = await filed();
    let read = "";
    let path = "";
    vi.mocked(extractFrames).mockImplementation(async (file) => {
      path = file;
      read = await readFile(file, "utf8");
      return [{ at: 0, png: new Uint8Array([1]) }];
    });

    const state = await attachRecording(
      id,
      {},
      upload("door.webm", "video/webm"),
    );

    expect(state).toEqual({});
    // ffmpeg read the upload from a temporary file, which is gone now.
    expect(read).toBe("fake video bytes");
    expect(path).toMatch(/recording\.webm$/);
    expect(existsSync(path)).toBe(false);
    expect(await listRecordings(id)).toMatchObject([
      {
        name: "door.webm",
        seconds: 4.5,
        scenes,
        summary: "0:00-0:04.5: A badge reader rejects a card.",
      },
    ]);
    expect(refresh).toHaveBeenCalledOnce();
    expect(track).toHaveBeenCalledExactlyOnceWith("recording_attached", {
      requestId: id,
      team: "finance",
      seconds: 5,
    });
  });

  test.each([
    [
      "a file that isn't a video",
      upload("notes.txt", "text/plain"),
      "notes.txt isn't a video.",
    ],
    ["no file", new FormData(), "Choose a video to attach."],
    [
      "an empty file",
      upload("door.mp4", "video/mp4", ""),
      "Choose a video to attach.",
    ],
  ])("turns down %s without reading anything", async (_, form, error) => {
    const { id } = await filed();

    expect(await attachRecording(id, {}, form)).toEqual({ error });
    expect(extractFrames).not.toHaveBeenCalled();
    expect(await listRecordings(id)).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("says why a recording couldn't be read, and still removes its file", async () => {
    const { id } = await filed();
    let path = "";
    vi.mocked(duration).mockImplementation(async (file) => {
      path = file;
      throw new Error("ffmpeg couldn't read it.");
    });

    const state = await attachRecording(
      id,
      {},
      upload("door.mp4", "video/mp4"),
    );

    expect(state).toEqual({
      error: "WorkBot couldn't read door.mp4: ffmpeg couldn't read it.",
    });
    expect(existsSync(path)).toBe(false);
    expect(await listRecordings(id)).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });

  test("reads nothing for a request that's gone", async () => {
    const state = await attachRecording(
      crypto.randomUUID(),
      {},
      upload("door.mp4", "video/mp4"),
    );

    expect(state).toEqual({ error: "This request is gone." });
    expect(duration).not.toHaveBeenCalled();
  });
});

describe("askAboutRecording", () => {
  function asking(question: string) {
    const form = new FormData();
    form.set("question", question);
    return form;
  }

  test("answers from the recording's stored frame notes", async () => {
    const { id } = await filed();
    const recording = await saveRecording({
      requestId: id,
      name: "door.mp4",
      seconds: 4,
      scenes,
      summary: "",
    });
    vi.mocked(askRecording)
      .mockReset()
      .mockResolvedValue("The screen read CARD REJECTED at 0:02.");

    const state = await askAboutRecording(
      recording.id,
      {},
      asking(" What did the screen say? "),
    );

    expect(state).toEqual({
      question: "What did the screen say?",
      answer: "The screen read CARD REJECTED at 0:02.",
    });
    expect(askRecording).toHaveBeenCalledWith(
      scenes,
      "What did the screen say?",
      "small-model",
    );
  });

  test("asks for a question, and answers nothing for a recording that's gone", async () => {
    vi.mocked(askRecording).mockReset();

    expect(
      await askAboutRecording(crypto.randomUUID(), {}, asking(" ")),
    ).toEqual({
      error: "Ask a question about the recording.",
    });
    expect(
      await askAboutRecording(crypto.randomUUID(), {}, asking("What?")),
    ).toEqual({ question: "What?", error: "This recording is gone." });
    expect(askRecording).not.toHaveBeenCalled();
  });
});
