import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { PromptSplit } from "@/components/organisms/prompt-split";
import type { PromptVersion } from "@/lib/prompt-model";

const first: PromptVersion = {
  name: "workbot/system",
  version: 1,
  text: "You are WorkBot.",
  note: "Version 1, from the code.",
  share: 50,
  createdAt: "2026-12-24T06:00:00.000Z",
};

test("lists each version with its note, date, share and text, and marks the live ones", () => {
  const html = renderToStaticMarkup(
    <PromptSplit
      action={async () => ({})}
      versions={[
        first,
        {
          ...first,
          version: 2,
          text: "You are WorkBot. Cite a source.",
          note: "Sources",
          share: 50,
        },
        { ...first, version: 3, text: "Draft.", note: "Draft", share: 0 },
      ]}
    />,
  );

  expect(html).toMatch(
    />workbot\/system@1<[\s\S]*?>Live<[\s\S]*?Version 1, from the code\.[\s\S]*?24 Dec 2026, 06:00/,
  );
  expect(html).toMatch(
    /name="share\.1"[^>]*value="50"|value="50"[^>]*name="share\.1"/,
  );
  expect(html).toContain("You are WorkBot. Cite a source.");
  // Version 3 has no traffic, so it isn't live.
  expect(html.match(/>Live</g)).toHaveLength(2);
  expect(html).toContain("Save the split");
});
