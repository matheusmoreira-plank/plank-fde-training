import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { RequestRecordings } from "@/components/organisms/request-recordings";
import type { Recording } from "@/lib/recording-model";

const attach = async () => ({});
const ask = async () => ({});

const recording: Recording = {
  id: "5b0d3c1e-2f4a-4c7d-9e8b-1a2b3c4d5e6f",
  requestId: "0b6c3f4e-9f0a-4c56-8b1e-7a2d1c9e5f30",
  name: "door.webm",
  seconds: 75.4,
  scenes: [{ at: 0, text: "A badge reader." }],
  summary:
    "0:00-0:30: A badge reader by the door.\n0:30-1:15: Its screen reads CARD REJECTED.",
  createdAt: "2026-12-22T19:30:00.000Z",
};

describe("RequestRecordings", () => {
  test("lists each recording with its length, when it was read, its timeline and a question box", () => {
    const html = renderToStaticMarkup(
      <RequestRecordings
        recordings={[recording]}
        attach={attach}
        ask={ask}
        limitBytes={4_000_000}
      />,
    );

    expect(html).toContain(">Recordings</h2>");
    expect(html).toContain(">door.webm</h3>");
    expect(html).toContain("1:15 · read");
    expect(html).toContain("22 Dec 2026, 19:30");
    expect(html).toMatch(/0:00-0:30 <\/span>A badge reader by the door\./);
    expect(html).toMatch(/0:30-1:15 <\/span>Its screen reads CARD REJECTED\./);
    expect(html).toContain('aria-label="Ask about this recording"');
    expect(html).toContain(">Attach a recording</button>");
    expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="video\/\*"/);
  });

  test("says there are none yet", () => {
    const html = renderToStaticMarkup(
      <RequestRecordings
        recordings={[]}
        attach={attach}
        ask={ask}
        limitBytes={4_000_000}
      />,
    );

    expect(html).toContain("No recordings yet.");
    expect(html).toContain(">Attach a recording</button>");
  });
});
