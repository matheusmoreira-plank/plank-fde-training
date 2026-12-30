import { config } from "@/lib/config";

// Runs once as a server starts, before it takes a request: every settings
// level is parsed (src/lib/settings.ts), so a wrong customer's file, a wrong
// content/defaults.json or a wrong ROUTES fails the start, naming the field
// or the pair, rather than the first request that needs a model.
export async function register() {
  if (config.nextRuntime === "edge") return;
  const { settings } = await import("@/lib/settings");
  settings();
}
