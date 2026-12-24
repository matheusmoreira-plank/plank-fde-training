import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import { describe, expect, it } from "vitest";
import {
  COMMANDS_DIR,
  OPENCODE_AGENTS_DIR,
  SKILLS_DIR,
  agents,
  commands,
} from "./sync-commands.mjs";

// The 3 CLIs read their own files, so a server, an instruction file, a skill or
// a command added to one must be added to the others. These tests read the
// files and change nothing.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
// OpenCode's instructions that aren't a folder's AGENTS.md.
const EXTRA_INSTRUCTIONS = ["brain/README.md"];

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), "utf8");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordAt(value: unknown, where: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${where} is not an object.`);
  return value;
}

function readJsonc(file: string): unknown {
  const errors: ParseError[] = [];
  const value: unknown = parseJsonc(read(file), errors, {
    allowTrailingComma: true,
  });
  if (errors.length > 0) throw new Error(`${file} does not parse.`);
  return value;
}

// The repository's own files: tracked, or new and not ignored. Git doesn't
// list the files of a checkout nested inside, such as a worktree under
// .claude/worktrees/, so its copies of AGENTS.md don't count. A tracked file
// deleted from the working tree is still in git's list, so it is left out.
function repositoryFiles(): string[] {
  return execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file !== "" && existsSync(path.join(ROOT, file)));
}

// The folders below the root that hold a file with this name.
function nestedFolders(files: string[], name: string): string[] {
  return files
    .filter((file) => path.posix.basename(file) === name && file !== name)
    .map((file) => path.posix.dirname(file))
    .sort();
}

describe("MCP servers", () => {
  const claude = Object.keys(
    recordAt(
      recordAt(readJsonc(".mcp.json"), ".mcp.json").mcpServers,
      ".mcp.json mcpServers",
    ),
  ).sort();
  const codex = Object.keys(
    recordAt(
      recordAt(parseToml(read(".codex/config.toml")), "config.toml")
        .mcp_servers,
      "config.toml mcp_servers",
    ),
  ).sort();
  const opencode = Object.keys(
    recordAt(
      recordAt(
        recordAt(readJsonc("opencode.jsonc"), "opencode.jsonc").mcp,
        "opencode.jsonc mcp",
      ).servers,
      "opencode.jsonc mcp.servers",
    ),
  ).sort();

  it("are named in .mcp.json", () => {
    expect(claude.length).toBeGreaterThan(0);
  });

  it("are the same in .codex/config.toml", () => {
    expect(codex).toEqual(claude);
  });

  it("are the same in opencode.jsonc", () => {
    expect(opencode).toEqual(claude);
  });
});

describe("instruction files", () => {
  const files = repositoryFiles();
  const agentFolders = nestedFolders(files, "AGENTS.md");
  const claudeFolders = nestedFolders(files, "CLAUDE.md");
  const instructions = recordAt(
    readJsonc("opencode.jsonc"),
    "opencode.jsonc",
  ).instructions;

  it("include the nested AGENTS.md files", () => {
    expect(agentFolders.length).toBeGreaterThan(0);
  });

  it("pair each nested AGENTS.md with a CLAUDE.md, and each CLAUDE.md with an AGENTS.md", () => {
    expect(claudeFolders).toEqual(agentFolders);
  });

  it("have each nested CLAUDE.md read @AGENTS.md", () => {
    for (const folder of claudeFolders) {
      const claude = `${folder}/CLAUDE.md`;
      expect(read(claude).trim(), `${claude} must read @AGENTS.md`).toBe(
        "@AGENTS.md",
      );
    }
  });

  it("are exactly the nested AGENTS.md files in opencode.jsonc, beside its extras", () => {
    expect(Array.isArray(instructions)).toBe(true);
    const listed = (instructions as unknown[]).filter(
      (entry) => !EXTRA_INSTRUCTIONS.includes(String(entry)),
    );
    expect([...listed].sort()).toEqual(
      agentFolders.map((folder) => `${folder}/AGENTS.md`),
    );
    for (const extra of EXTRA_INSTRUCTIONS) {
      expect(files, `${extra} is listed but missing`).toContain(extra);
    }
  });
});

describe("skills", () => {
  const link = path.join(ROOT, ".agents", "skills");

  it("reach Codex through .agents/skills, a link to .claude/skills", () => {
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe("../.claude/skills");
    expect(realpathSync(link)).toBe(realpathSync(SKILLS_DIR));
  });
});

describe("OpenCode's commands", () => {
  const expected = commands();

  it("are one per skill", () => {
    const files = readdirSync(COMMANDS_DIR).sort();
    expect(files).toEqual([...expected.keys()].sort());
  });

  it("each equal what scripts/sync-commands.mjs writes", () => {
    for (const [file, text] of expected) {
      expect(
        readFileSync(path.join(COMMANDS_DIR, file), "utf8"),
        `${file} is stale: run pnpm sync:commands`,
      ).toBe(text);
    }
  });
});

describe("OpenCode's agents", () => {
  const expected = agents();

  it("include the reviewers /pr-review starts", () => {
    expect([...expected.keys()]).toEqual(
      expect.arrayContaining([
        "bug-hunter.md",
        "performance-reviewer.md",
        "security-reviewer.md",
      ]),
    );
  });

  it("are one per shared agent, each equal to what the script writes", () => {
    expect(readdirSync(OPENCODE_AGENTS_DIR).sort()).toEqual(
      [...expected.keys()].sort(),
    );
    for (const [file, text] of expected) {
      expect(
        readFileSync(path.join(OPENCODE_AGENTS_DIR, file), "utf8"),
        `${file} is stale: run pnpm sync:commands`,
      ).toBe(text);
    }
  });
});
