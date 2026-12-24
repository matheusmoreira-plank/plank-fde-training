import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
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
  CODEX_AGENTS_DIR,
  COMMANDS_DIR,
  OPENCODE_AGENTS_DIR,
  SKILLS_DIR,
  agentFor,
  agents,
  codexAgents,
  commandFor,
  commands,
  generatedFiles,
  parse,
  skillNames,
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
// With -z, git separates the paths with NUL and doesn't quote the ones with
// characters outside ASCII.
function repositoryFiles(): string[] {
  return execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: ROOT, encoding: "utf8" },
  )
    .split("\0")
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

  it("start at the root, where CLAUDE.md imports AGENTS.md", () => {
    expect(files).toContain("AGENTS.md");
    expect(files).toContain("CLAUDE.md");
    expect(read("CLAUDE.md").trim(), "CLAUDE.md must read @AGENTS.md").toBe(
      "@AGENTS.md",
    );
  });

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

  it("are exactly the nested AGENTS.md files and the extras in opencode.jsonc", () => {
    expect(Array.isArray(instructions)).toBe(true);
    expect([...(instructions as unknown[])].sort()).toEqual(
      [
        ...agentFolders.map((folder) => `${folder}/AGENTS.md`),
        ...EXTRA_INSTRUCTIONS,
      ].sort(),
    );
    for (const extra of EXTRA_INSTRUCTIONS) {
      expect(files, `${extra} is listed but missing`).toContain(extra);
    }
  });
});

describe("skills", () => {
  const link = path.join(ROOT, ".agents", "skills");
  const skills = skillNames();

  // Every CLI finds a skill by the name in its front matter, and chooses it
  // from its description, so both must be there, and the name must be its
  // folder's.
  it.each(skills)(
    "have a name matching the folder, and a description: %s",
    (name) => {
      const { field } = parse(
        `.claude/skills/${name}/SKILL.md`,
        read(`.claude/skills/${name}/SKILL.md`),
      );
      expect(field("name")).toBe(name);
      expect(field("description")?.trim()).toBeTruthy();
    },
  );

  // Codex and OpenCode read the same SKILL.md files, and set none of Claude
  // Code's variables, so a skill names its paths from the repository's root.
  it.each(skills)("name no Claude Code variable: %s", (name) => {
    expect(read(`.claude/skills/${name}/SKILL.md`)).not.toMatch(/\$\{?CLAUDE_/);
  });

  // Each CLI also finds skills, commands and agents in other folders: Claude
  // Code in .claude/commands and a nested .claude/skills, Codex in any
  // .agents/skills from where it starts, and OpenCode in .opencode/skills. One
  // there would reach some CLIs alone, so the repository's are only in the
  // shared sources and the folders the sync writes, which other tests check.
  it("live only in the shared folders", () => {
    const shared = [
      ".claude/skills/",
      ".claude/agents/",
      ".opencode/commands/",
      ".opencode/agents/",
    ];
    // A linked folder is one path in git's list, with no slash after it, so
    // the folder's own name counts too; the root's .agents/skills is the one
    // link that is meant to be there.
    const elsewhere = repositoryFiles().filter(
      (file) =>
        /(^|\/)\.(agents|claude|opencode)\/(skills?|commands?|agents?)(\/|$)/.test(
          file,
        ) &&
        file !== ".agents/skills" &&
        !shared.some((folder) => file.startsWith(folder)),
    );
    expect(elsewhere).toEqual([]);
  });

  // The sync reads each skill folder's own SKILL.md, so a SKILL.md deeper in
  // a skill's folder would be a skill without a command.
  it("each sit directly in .claude/skills", () => {
    const nested = repositoryFiles().filter(
      (file) =>
        file.startsWith(".claude/skills/") &&
        path.posix.basename(file) === "SKILL.md" &&
        !/^\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file),
    );
    expect(nested).toEqual([]);
  });

  it("reach Codex through .agents/skills, a link to .claude/skills", () => {
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe("../.claude/skills");
    expect(realpathSync(link)).toBe(realpathSync(SKILLS_DIR));
  });
});

// The committed files in a folder that are still on disk. A file the sync
// just wrote or removed may not be staged yet: the tests that compare the
// generated files with their sources cover those.
function committed(folder: string): string[] {
  return execFileSync("git", ["ls-files", "-z", "--", folder], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\0")
    .filter((file) => file !== "" && existsSync(path.join(ROOT, file)));
}

// Committed files in .opencode/ that the sync didn't write, such as a skill in
// .opencode/skills/ or a hand-written command, would reach OpenCode alone.
describe("OpenCode's own folder", () => {
  it("commits only what scripts/sync-commands.mjs writes", () => {
    const generated = new Set([
      ...generatedFiles(COMMANDS_DIR).map(
        (file) => `.opencode/commands/${file}`,
      ),
      ...generatedFiles(OPENCODE_AGENTS_DIR).map(
        (file) => `.opencode/agents/${file}`,
      ),
    ]);
    expect(
      committed(".opencode").filter((file) => !generated.has(file)),
    ).toEqual([]);
  });
});

describe("front matter fields", () => {
  it("join a list only for tools", () => {
    const { field } = parse(
      "x.md",
      "---\nname: [component]\ndescription: [a, b]\ntools: Read, Grep\n---\n\nBody.",
    );
    expect(field("name")).toBeUndefined();
    expect(field("description")).toBeUndefined();
    const listed = parse("x.md", "---\ntools: [Read, Grep]\n---\n\nBody.");
    expect(listed.field("tools")).toBe("Read, Grep");
    const number = parse("x.md", "---\nname: 5\n---\n\nBody.");
    expect(number.field("name")).toBeUndefined();
  });

  it("make a list description an error for a command and an agent", () => {
    const text = "---\nname: x\ndescription: [a, b]\n---\n\nBody.";
    expect(() => commandFor("x", text)).toThrow("has no description.");
    expect(() => agentFor("x", text)).toThrow("has no description.");
  });

  it("fail a skill whose name is a list, naming the skill", () => {
    const { field } = parse(
      ".claude/skills/x/SKILL.md",
      "---\nname: [x]\ndescription: Does x.\n---\n\nBody.",
    );
    expect(field("name")).not.toBe("x");
  });
});

describe("OpenCode's commands", () => {
  const expected = commands();

  it("are one per skill", () => {
    expect(generatedFiles(COMMANDS_DIR)).toEqual([...expected.keys()].sort());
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
    expect(generatedFiles(OPENCODE_AGENTS_DIR)).toEqual(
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

// The env files Next.js reads, which no CLI may open, and the example file
// that every CLI may, since the setup steps copy it.
const ENV_FILES = [
  ".env",
  ".env.local",
  ".env.development",
  ".env.development.local",
  ".env.production",
  ".env.production.local",
  ".env.test",
  ".env.test.local",
];
const EXAMPLE_FILE = ".env.example";

// Where an env file sits: at the root, and in the app.
const ENV_FOLDERS = ["", "apps/web/"];

// A path glob from the repository's root, where **/ stands for any folders,
// none included, and * for any characters but "/".
function matchesPath(pattern: string, file: string): boolean {
  const source = pattern
    .split("**/")
    .map((part) =>
      part
        .split("*")
        .map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^/]*"),
    )
    .join("(?:[^/]+/)*");
  return new RegExp(`^${source}$`).test(file);
}

describe("env files", () => {
  const claudeDenied = (
    recordAt(
      recordAt(readJsonc(".claude/settings.json"), "settings.json").permissions,
      "settings.json permissions",
    ).deny as string[]
  )
    .map((rule) => /^Read\(\.\/(.+)\)$/.exec(rule)?.[1])
    .filter((pattern): pattern is string => pattern !== undefined);

  // The profile Codex selects, so a deny in a profile it doesn't use counts
  // for nothing.
  const codex = recordAt(parseToml(read(".codex/config.toml")), "config.toml");
  const profileName = String(codex.default_permissions);
  const profile = recordAt(
    recordAt(codex.permissions, "config.toml permissions")[profileName],
    `config.toml permissions.${profileName}`,
  );
  const codexFilesystem = recordAt(
    profile.filesystem,
    `config.toml permissions.${profileName}.filesystem`,
  );

  it("are covered by the profile Codex selects, which extends :workspace", () => {
    expect(codex.default_permissions).toBe("workbot");
    expect(profile.extends).toBe(":workspace");
  });
  const codexDenied = Object.entries(
    recordAt(codexFilesystem[":workspace_roots"], ":workspace_roots"),
  )
    .filter(([, access]) => access === "deny")
    .map(([pattern]) => pattern);

  // OpenCode's rules are ordered, the last match wins, and its * also
  // stands for "/".
  const opencodeRules = (
    recordAt(readJsonc("opencode.jsonc"), "opencode.jsonc")
      .permissions as Array<{
      action: string;
      resource: string;
      effect: string;
    }>
  ).filter((rule) => rule.action === "read");
  function opencodeRead(file: string): string | undefined {
    const matching = opencodeRules.filter((rule) =>
      new RegExp(
        `^${rule.resource
          .split("*")
          .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
          .join(".*")}$`,
      ).test(file),
    );
    return matching.at(-1)?.effect;
  }

  it.each(ENV_FILES)(
    "are denied to every CLI, at the root and in the app: %s",
    (name) => {
      for (const file of ENV_FOLDERS.map((folder) => `${folder}${name}`)) {
        expect(
          claudeDenied.some((pattern) => matchesPath(pattern, file)),
          `Claude Code can read ${file}`,
        ).toBe(true);
        expect(
          codexDenied.some((pattern) => matchesPath(pattern, file)),
          `Codex can read ${file}`,
        ).toBe(true);
        expect(opencodeRead(file), `OpenCode can read ${file}`).toBe("deny");
      }
    },
  );

  it("leave the example file readable", () => {
    for (const file of ENV_FOLDERS.map(
      (folder) => `${folder}${EXAMPLE_FILE}`,
    )) {
      expect(claudeDenied.some((pattern) => matchesPath(pattern, file))).toBe(
        false,
      );
      expect(codexDenied.some((pattern) => matchesPath(pattern, file))).toBe(
        false,
      );
      expect(opencodeRead(file)).not.toBe("deny");
    }
  });
});

describe("Codex's agents", () => {
  const expected = codexAgents();

  it("include the reviewers pr-review starts", () => {
    expect([...expected.keys()]).toEqual(
      expect.arrayContaining([
        "bug-hunter.toml",
        "performance-reviewer.toml",
        "security-reviewer.toml",
      ]),
    );
  });

  it("are one per shared agent, each equal to what the script writes", () => {
    expect(generatedFiles(CODEX_AGENTS_DIR)).toEqual(
      [...expected.keys()].sort(),
    );
    for (const [file, text] of expected) {
      expect(
        readFileSync(path.join(CODEX_AGENTS_DIR, file), "utf8"),
        `${file} is stale: run pnpm sync:commands`,
      ).toBe(text);
    }
  });

  // .codex/ also holds a person's local files, which git doesn't track; what
  // is committed there is the config and the generated agents.
  it("are, with config.toml, all that .codex/ commits", () => {
    const allowed = new Set([
      ".codex/config.toml",
      ...generatedFiles(CODEX_AGENTS_DIR).map(
        (file) => `.codex/agents/${file}`,
      ),
    ]);
    expect(committed(".codex").filter((file) => !allowed.has(file))).toEqual(
      [],
    );
  });
});
