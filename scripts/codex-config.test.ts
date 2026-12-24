import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const config = parseToml(
  readFileSync(path.join(ROOT, ".codex", "config.toml"), "utf8"),
);
const servers = isRecord(config.mcp_servers) ? config.mcp_servers : {};
const local = Object.entries(servers).filter(
  ([, server]) => isRecord(server) && typeof server.command === "string",
);

// Codex resolves a relative path in a project's config from its .codex/
// folder, so a local server's cwd must lead back to the repository's root, or
// its relative paths point nowhere.
describe(".codex/config.toml local servers", () => {
  it("has local servers to check", () => {
    expect(local.length).toBeGreaterThan(0);
  });

  it.each(local)("%s starts from the repository's root", (_name, server) => {
    const s = server as Record<string, unknown>;
    expect(typeof s.cwd).toBe("string");
    const cwd = path.resolve(ROOT, ".codex", s.cwd as string);
    expect(cwd).toBe(ROOT);
    const args = Array.isArray(s.args) ? s.args : [];
    const entries = args.filter(
      (a): a is string => typeof a === "string" && a.endsWith(".ts"),
    );
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(existsSync(path.resolve(cwd, entry))).toBe(true);
    }
  });
});
