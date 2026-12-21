import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { MemoryList } from "@/components/organisms/memory-list";
import type { Memory } from "@/lib/memory-model";

const noop = async () => {};

function entry(kind: Memory["kind"], text: string, n: number): Memory {
  return {
    id: `8f1c2a4e-5b6d-4e7f-9a0b-1c2d3e4f5a6${n}`,
    kind,
    text,
    createdAt: "2026-12-21T15:00:00.000Z",
  };
}

describe("MemoryList", () => {
  test("groups the memories by kind, each with a Forget button", () => {
    const html = renderToStaticMarkup(
      <MemoryList
        memories={[
          entry("entity", "The person works on the finance team.", 1),
          entry("preference", "The person wants short answers.", 2),
          entry("case", "The person owns the VPN rollout.", 3),
          entry("preference", "The person writes in English.", 4),
        ]}
        forgetAction={noop}
        forgetAllAction={noop}
      />,
    );
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

    expect(text).toContain(
      "Preferences The person wants short answers. Forget The person writes in English. Forget",
    );
    expect(text.indexOf("Preferences")).toBeLessThan(
      text.indexOf("Teams, people and systems"),
    );
    expect(text.indexOf("Teams, people and systems")).toBeLessThan(
      text.indexOf("Cases"),
    );
    expect(html.match(/aria-label="Forget: /g)).toHaveLength(4);
    expect(text).toContain(
      "WorkBot will forget all 4 things it remembers about you.",
    );
  });

  test("says when WorkBot remembers nothing yet", () => {
    const html = renderToStaticMarkup(
      <MemoryList memories={[]} forgetAction={noop} forgetAllAction={noop} />,
    );

    expect(html).toContain("doesn&#x27;t remember anything about you yet");
    expect(html).not.toContain("Forget all");
  });
});
