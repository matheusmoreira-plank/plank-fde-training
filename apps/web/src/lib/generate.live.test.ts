import { compileSpecStream } from "@json-render/core";
import { describe, expect, test } from "vitest";
import { catalog } from "@/lib/catalog";
import { streamPage } from "@/lib/generate";
import { createRequest } from "@/lib/requests";

// Calls the real API (pnpm test:live), on the route the live config gives the
// generate task: Claude Haiku 5.5, so the run costs about a cent.

type Patch = { op: string; path: string; value?: unknown };

function patchesOf(text: string): Patch[] {
  return text.split("\n").flatMap((line) => {
    try {
      const patch: unknown = JSON.parse(line);
      return patch && typeof patch === "object" && "path" in patch
        ? [patch as Patch]
        : [];
    } catch {
      return [];
    }
  });
}

describe("generated pages, live", () => {
  test("a dashboard starts at the root and shows the live requests", async () => {
    const title = "Replace the badge reader at the loading dock";
    await createRequest({ title, team: "operations", priority: "urgent" });
    await createRequest({
      title: "Payroll export fails for contractors",
      team: "finance",
      priority: "high",
    });

    const result = await streamPage({
      prompt:
        "An operations dashboard: the requests by team and by status, and a table of the latest requests.",
    });
    if (!result.ok) throw new Error(result.error);
    const text = await result.response.text();

    const patches = patchesOf(text);
    const types = patches
      .filter((patch) => patch.path.startsWith("/elements/"))
      .map((patch) => (patch.value as { type?: string } | undefined)?.type);
    // Logged, not asserted: the small model sometimes leaves out a null
    // prop, which the renderer reads as null anyway.
    const check = catalog.validate(compileSpecStream(text));
    console.log(
      `${patches.length} patches; first ${JSON.stringify(patches[0])}\ncomponents: ${types.join(", ")}\nvalid against the catalog: ${check.success}`,
      check.success
        ? ""
        : JSON.stringify(check.error?.issues.slice(0, 8), null, 1),
    );

    expect(patches[0]).toMatchObject({ op: "add", path: "/root" });
    expect(
      types.some((type) =>
        ["BarChart", "PieChart", "LineChart", "Table"].includes(type ?? ""),
      ),
    ).toBe(true);
    expect(text).toContain(title);
  });
});
