import { afterEach, describe, expect, test, vi } from "vitest";

// The config as a deployment with the given variables reads it.
async function configWith(variables: Record<string, string>) {
  for (const [name, value] of Object.entries(variables)) {
    vi.stubEnv(name, value);
  }
  vi.resetModules();
  return (await import("@/lib/config")).config;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("config.appUrl", () => {
  test("is APP_URL when set, without its trailing slash", async () => {
    const config = await configWith({
      APP_URL: "https://staging.workbot.example/",
      VERCEL_PROJECT_PRODUCTION_URL: "workbot.example",
    });

    expect(config.appUrl).toBe("https://staging.workbot.example");
  });

  test("is production's address on Vercel, else the local server's", async () => {
    expect(
      (
        await configWith({
          APP_URL: "",
          VERCEL_PROJECT_PRODUCTION_URL: "workbot.example",
        })
      ).appUrl,
    ).toBe("https://workbot.example");
    expect(
      (
        await configWith({
          APP_URL: "",
          VERCEL_PROJECT_PRODUCTION_URL: "",
          PORT: "3100",
        })
      ).appUrl,
    ).toBe("http://localhost:3100");
  });
});
