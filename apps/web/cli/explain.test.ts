import { afterEach, describe, expect, it, vi } from "vitest";

import { explain } from "@/lib/explainer";

import { run } from "./explain";

vi.mock("@/lib/explainer", () => ({ explain: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(explain).mockReset();
});

describe("pnpm explain", () => {
  it.each(["--help", "-h"])(
    "prints usage for %s without a run",
    async (flag) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      expect(await run([flag])).toBe(0);
      expect(log).toHaveBeenCalledWith(
        expect.stringContaining("Usage: pnpm explain"),
      );
      expect(explain).not.toHaveBeenCalled();
    },
  );

  it("exits 1 on any other flag", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run(["--verbose", "why"])).toBe(1);
    expect(error).toHaveBeenCalled();
    expect(explain).not.toHaveBeenCalled();
  });

  it("exits 1 without a question", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await run([])).toBe(1);
    expect(explain).not.toHaveBeenCalled();
  });

  it("runs a plain question", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(explain).mockResolvedValue({
      approved: true,
      reply: "Hi",
      turns: 1,
      cost: 0.01,
    } as Awaited<ReturnType<typeof explain>>);
    expect(await run(["Where", "is my refund?"])).toBe(0);
    expect(explain).toHaveBeenCalledWith(
      "Where is my refund?",
      expect.any(Object),
    );
  });
});
