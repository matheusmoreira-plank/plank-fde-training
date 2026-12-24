import { describe, expect, it } from "vitest";

import { formatDollars, formatMs, tenantLabel } from "@/lib/trace-model";

describe("formatMs", () => {
  it("shows a dash when the call wasn't timed", () => {
    expect(formatMs(null)).toBe("—");
  });

  it("rounds under a second to whole ms", () => {
    expect(formatMs(0)).toBe("0 ms");
    expect(formatMs(999.4)).toBe("999 ms");
  });

  it("shows 999.5 ms and over as seconds, never 1000 ms", () => {
    expect(formatMs(999.5)).toBe("1.0 s");
    expect(formatMs(999.6)).toBe("1.0 s");
    expect(formatMs(999.9)).toBe("1.0 s");
    expect(formatMs(1000)).toBe("1.0 s");
    expect(formatMs(2540)).toBe("2.5 s");
  });
});

describe("formatDollars", () => {
  it("writes zero without decimals", () => {
    expect(formatDollars(0)).toBe("$0");
  });

  it("keeps 4 decimals under a cent", () => {
    expect(formatDollars(0.005)).toBe("$0.0050");
  });

  it("keeps 2 decimals from a cent up", () => {
    expect(formatDollars(1.234)).toBe("$1.23");
  });
});

describe("tenantLabel", () => {
  it("shortens a UUID", () => {
    expect(tenantLabel("123e4567-e89b-12d3-a456-426614174000")).toBe(
      "visitor 123e4567",
    );
  });

  it("leaves any other name alone", () => {
    expect(tenantLabel("anonymous")).toBe("anonymous");
    expect(tenantLabel("workbot/system@2")).toBe("workbot/system@2");
    expect(tenantLabel("123e4567-e89b-12d3-a456")).toBe(
      "123e4567-e89b-12d3-a456",
    );
  });
});
