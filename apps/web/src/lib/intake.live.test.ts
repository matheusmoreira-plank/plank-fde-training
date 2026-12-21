import { describe, expect, test } from "vitest";
import { chatModel } from "@/lib/chat";
import { triage } from "@/lib/intake";

// Calls the real API (pnpm test:live) on the small model, Claude Haiku 5.5,
// so the run costs well under a cent.

describe("intake, live", () => {
  test("triages a printer problem to operations, with a title that names it", async () => {
    const triaged = await triage(
      `Hello,

Since Monday the label printer at the Porto warehouse prints every shipping label blank, so the packing team is writing addresses by hand. We ship about 200 orders a day.

Could someone take a look?

Best,
Rita Sousa
Warehouse lead`,
      chatModel({ size: "small" }),
    );
    console.log(triaged);

    expect(triaged.team).toBe("operations");
    expect(["high", "normal"]).toContain(triaged.priority);
    expect(triaged.title.length).toBeLessThan(120);
    expect(triaged.title).toMatch(/printer|label/i);
    expect(triaged.body).not.toMatch(/^Hello/);
  });
});
