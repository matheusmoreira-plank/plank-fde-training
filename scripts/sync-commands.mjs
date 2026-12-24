// Writes OpenCode's commands from Claude Code's skills, and the agents they
// call for OpenCode and Codex: one .opencode/commands/<skill>.md per
// .claude/skills/<skill>/SKILL.md, so a person can run /<skill> in either CLI,
// and one .opencode/agents/<name>.md and .codex/agents/<name>.toml per agent
// in .claude/agents/, so pr-review finds its 3 reviewers in every CLI. Run
// pnpm sync:commands whenever a skill or an agent changes;
// scripts/agent-config.test.ts fails until the files match.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SKILLS_DIR = path.join(ROOT, ".claude", "skills");
export const AGENTS_DIR = path.join(ROOT, ".claude", "agents");
export const COMMANDS_DIR = path.join(ROOT, ".opencode", "commands");
export const OPENCODE_AGENTS_DIR = path.join(ROOT, ".opencode", "agents");
export const CODEX_AGENTS_DIR = path.join(ROOT, ".codex", "agents");

// The first line of every file this script writes, after a Markdown file's
// front matter opening. Only a file that starts with it is this script's to
// replace or remove, so a person's file that quotes it elsewhere stays.
export const MARKER = "# Written by scripts/sync-commands.mjs";
const HEADER = new RegExp(
  `^(?:---\\n)?${MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} from \\.claude/(skills|agents)/[^\\n]+\\.md\\.\\n`,
);
const TOML_LITERAL_END = "'''";

/**
 * A Markdown file's front matter, parsed as YAML, and its body. A field is a
 * string; only `tools` may be a list, joined with ", ", as Claude Code reads
 * an agent's tools. Any other value comes back undefined.
 *
 * @param {string} source the file's path, for the errors
 * @param {string} text the file's text
 * @returns {{ field: (name: string) => string | undefined, body: string }}
 */
export function parse(source, text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error(`${source} has no front matter.`);
  const [, frontMatter, body] = match;
  const data = parseYaml(frontMatter);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${source}'s front matter is not a map.`);
  }
  return {
    field: (name) => {
      const value = data[name];
      if (typeof value === "string") return value;
      if (name === "tools" && Array.isArray(value))
        return value.map(String).join(", ");
      return undefined;
    },
    body,
  };
}

/**
 * @param {string} source
 * @param {string | undefined} description
 * @returns {string}
 */
function required(source, description) {
  if (description === undefined || description.trim() === "") {
    throw new Error(`${source} has no description.`);
  }
  return description;
}

/**
 * Whether a Claude Code agent's tools leave it unable to change files.
 *
 * @param {string | undefined} tools its tools line, such as "Read, Grep"
 * @returns {boolean}
 */
function isReadOnly(tools) {
  if (tools === undefined) return false;
  const names = tools.split(",").map((tool) => tool.trim());
  return !names.includes("Edit") && !names.includes("Write");
}

/**
 * The OpenCode command for one skill. It keeps only the front matter OpenCode
 * documents, the description, and the skill's body as the prompt, whose
 * $ARGUMENTS and !`command` lines both CLIs read alike.
 *
 * @param {string} name the skill's folder name
 * @param {string} skill the text of its SKILL.md
 * @returns {string}
 */
export function commandFor(name, skill) {
  const source = `.claude/skills/${name}/SKILL.md`;
  const { field, body } = parse(source, skill);
  return [
    "---",
    `${MARKER} from ${source}.`,
    "# Edit the skill, then run pnpm sync:commands.",
    `description: ${JSON.stringify(required(source, field("description")))}`,
    "---",
    "",
    body.trimStart(),
  ].join("\n");
}

/**
 * The OpenCode subagent for one Claude Code agent: its description, and its
 * body as the system prompt. An agent whose tools have no Edit or Write, as
 * the reviewers', may not edit in OpenCode either.
 *
 * @param {string} name the agent's file name, without .md
 * @param {string} agent the text of its .claude/agents file
 * @returns {string}
 */
export function agentFor(name, agent) {
  const source = `.claude/agents/${name}.md`;
  const { field, body } = parse(source, agent);
  return [
    "---",
    `${MARKER} from ${source}.`,
    "# Edit the agent, then run pnpm sync:commands.",
    `description: ${JSON.stringify(required(source, field("description")))}`,
    "mode: subagent",
    ...(isReadOnly(field("tools"))
      ? [
          "permissions:",
          "  - action: edit",
          '    resource: "*"',
          "    effect: deny",
        ]
      : []),
    "---",
    "",
    body.trimStart(),
  ].join("\n");
}

/**
 * The Codex agent for one Claude Code agent: its name, its description, and
 * its body as the developer instructions, in a TOML literal string, so
 * nothing in it is escaped. A Codex agent can't narrow its parent's sandbox,
 * so a read-only agent is told not to edit instead.
 *
 * @param {string} name the agent's file name, without .md
 * @param {string} agent the text of its .claude/agents file
 * @returns {string}
 */
export function codexAgentFor(name, agent) {
  const source = `.claude/agents/${name}.md`;
  const { field, body } = parse(source, agent);
  if (body.includes(TOML_LITERAL_END)) {
    throw new Error(
      `${source} holds ${TOML_LITERAL_END}, which ends a TOML literal string.`,
    );
  }
  return [
    `${MARKER} from ${source}.`,
    "# Edit the agent, then run pnpm sync:commands.",
    `name = ${JSON.stringify(name)}`,
    `description = ${JSON.stringify(required(source, field("description")))}`,
    `developer_instructions = ${TOML_LITERAL_END}`,
    ...(isReadOnly(field("tools"))
      ? ["Don't edit any file: you only read and report.", ""]
      : []),
    body.trim(),
    TOML_LITERAL_END,
    "",
  ].join("\n");
}

/**
 * The skills' folder names. A folder linked into .claude/skills counts as
 * one, as every CLI follows the link.
 *
 * @returns {string[]}
 */
export function skillNames() {
  return readdirSync(SKILLS_DIR)
    .filter((name) => statSync(path.join(SKILLS_DIR, name)).isDirectory())
    .sort();
}

/**
 * Every skill's command, by its file name in .opencode/commands.
 *
 * @returns {Map<string, string>}
 */
export function commands() {
  return new Map(
    skillNames().map((name) => [
      `${name}.md`,
      commandFor(
        name,
        readFileSync(path.join(SKILLS_DIR, name, "SKILL.md"), "utf8"),
      ),
    ]),
  );
}

/**
 * The shared agents' names and texts. .claude/agents can also hold a person's
 * own agents, which git doesn't track, so only the tracked ones are shared.
 *
 * @returns {Array<[string, string]>}
 */
function sharedAgents() {
  const tracked = execFileSync(
    "git",
    // -z: NUL between paths, none of them quoted.
    ["ls-files", "-z", "--", ".claude/agents/*.md"],
    { cwd: ROOT, encoding: "utf8" },
  );
  return (
    tracked
      .split("\0")
      // The pathspec's * also crosses folders, and an agent is a file directly
      // in .claude/agents, as OpenCode and Codex read their agents' folders.
      .filter((file) => path.posix.dirname(file) === ".claude/agents")
      // A tracked agent deleted from the working tree is still in git's list
      // until the deletion is staged, and its generated files should go.
      .filter((file) => existsSync(path.join(ROOT, file)))
      .map((file) => path.posix.basename(file))
      .sort()
      .map((file) => [
        file.slice(0, -".md".length),
        readFileSync(path.join(AGENTS_DIR, file), "utf8"),
      ])
  );
}

/**
 * Every shared agent's OpenCode subagent, by its file name in .opencode/agents.
 *
 * @returns {Map<string, string>}
 */
export function agents() {
  return new Map(
    sharedAgents().map(([name, text]) => [`${name}.md`, agentFor(name, text)]),
  );
}

/**
 * Every shared agent's Codex agent, by its file name in .codex/agents.
 *
 * @returns {Map<string, string>}
 */
export function codexAgents() {
  return new Map(
    sharedAgents().map(([name, text]) => [
      `${name}.toml`,
      codexAgentFor(name, text),
    ]),
  );
}

/**
 * The files in a folder that this script wrote, by name.
 *
 * @param {string} dir
 * @returns {string[]}
 */
export function generatedFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        (entry.name.endsWith(".md") || entry.name.endsWith(".toml")) &&
        HEADER.test(readFileSync(path.join(dir, entry.name), "utf8")),
    )
    .map((entry) => entry.name)
    .sort();
}

/**
 * Writes these files into a folder, and removes the ones this script wrote
 * before that no source makes now. A file without the marker is a person's
 * own: it stays, and the script stops rather than write over it.
 *
 * @param {string} dir
 * @param {Map<string, string>} files
 * @returns {string[]}
 */
function rewrite(dir, files) {
  mkdirSync(dir, { recursive: true });
  const generated = new Set(generatedFiles(dir));
  for (const file of files.keys()) {
    if (existsSync(path.join(dir, file)) && !generated.has(file)) {
      throw new Error(
        `${path.relative(ROOT, path.join(dir, file))} is not one this script wrote; rename it or remove it first.`,
      );
    }
  }
  for (const file of generated) {
    if (!files.has(file)) rmSync(path.join(dir, file));
  }
  for (const [file, text] of files) writeFileSync(path.join(dir, file), text);
  return [...files.keys()];
}

export function syncCommands() {
  return {
    commands: rewrite(COMMANDS_DIR, commands()),
    agents: rewrite(OPENCODE_AGENTS_DIR, agents()),
    codexAgents: rewrite(CODEX_AGENTS_DIR, codexAgents()),
  };
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const written = syncCommands();
  console.log(
    `Wrote ${written.commands.length} commands: ${written.commands.join(", ")}`,
  );
  console.log(
    `Wrote ${written.agents.length} agents: ${written.agents.join(", ")}`,
  );
  console.log(
    `Wrote ${written.codexAgents.length} Codex agents: ${written.codexAgents.join(", ")}`,
  );
}
