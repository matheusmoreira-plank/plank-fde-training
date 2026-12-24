// Writes OpenCode's commands from Claude Code's skills, and the agents they
// call: one .opencode/commands/<skill>.md per .claude/skills/<skill>/SKILL.md,
// so a person can run /<skill> in either CLI, and one .opencode/agents/<name>.md
// per agent in .claude/agents/, so /pr-review finds its 3 reviewers. Run pnpm
// sync:commands whenever a skill or an agent changes;
// scripts/agent-config.test.ts fails until the files match.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SKILLS_DIR = path.join(ROOT, ".claude", "skills");
export const AGENTS_DIR = path.join(ROOT, ".claude", "agents");
export const COMMANDS_DIR = path.join(ROOT, ".opencode", "commands");
export const OPENCODE_AGENTS_DIR = path.join(ROOT, ".opencode", "agents");

// The line after the front matter's opening in every file this script writes.
// Only a Markdown file that starts with it is this script's to replace or
// remove, so a person's file that quotes it elsewhere stays.
export const MARKER = "# Written by scripts/sync-commands.mjs";
const HEADER = new RegExp(
  `^---\\n${MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} from \\.claude/(skills|agents)/[^\\n]+\\.md\\.\\n`,
);

/**
 * A Markdown file's front matter fields, one line each, and its body.
 *
 * @param {string} source the file's path, for the errors
 * @param {string} text the file's text
 * @returns {{ field: (name: string) => string | undefined, body: string }}
 */
function parse(source, text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (match === null) throw new Error(`${source} has no front matter.`);
  const [, frontMatter, body] = match;
  return {
    field: (name) => new RegExp(`^${name}: (.+)$`, "m").exec(frontMatter)?.[1],
    body,
  };
}

/**
 * @param {string} source
 * @param {string | undefined} description
 * @returns {string}
 */
function required(source, description) {
  if (description === undefined) {
    throw new Error(`${source} has no description.`);
  }
  return description;
}

/**
 * The OpenCode command for one skill. It keeps only the front matter OpenCode
 * documents, the description, and the skill's body as the prompt, whose
 * $ARGUMENTS and !`command` lines both CLIs read alike. Claude Code's
 * ${CLAUDE_PROJECT_DIR} becomes ".", since OpenCode runs a command's shell
 * lines in the project's folder.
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
    `description: ${required(source, field("description"))}`,
    "---",
    "",
    body.trimStart().replaceAll("${CLAUDE_PROJECT_DIR}", "."),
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
  const tools = (field("tools") ?? "").split(",").map((tool) => tool.trim());
  const readOnly =
    field("tools") !== undefined &&
    !tools.includes("Edit") &&
    !tools.includes("Write");
  return [
    "---",
    `${MARKER} from ${source}.`,
    "# Edit the agent, then run pnpm sync:commands.",
    `description: ${required(source, field("description"))}`,
    "mode: subagent",
    ...(readOnly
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
 * Every skill's command, by its file name in .opencode/commands.
 *
 * @returns {Map<string, string>}
 */
export function commands() {
  return new Map(
    readdirSync(SKILLS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => [
        `${entry.name}.md`,
        commandFor(
          entry.name,
          readFileSync(path.join(SKILLS_DIR, entry.name, "SKILL.md"), "utf8"),
        ),
      ]),
  );
}

/**
 * Every shared agent's subagent, by its file name in .opencode/agents. The
 * folder can also hold a person's own agents, which git doesn't track, so
 * only the tracked ones are shared.
 *
 * @returns {Map<string, string>}
 */
export function agents() {
  const tracked = execFileSync(
    "git",
    // -z: NUL between paths, none of them quoted.
    ["ls-files", "-z", "--", ".claude/agents/*.md"],
    {
      cwd: ROOT,
      encoding: "utf8",
    },
  );
  return new Map(
    tracked
      .split("\0")
      // The pathspec's * also crosses folders, and an agent is a file directly
      // in .claude/agents, as OpenCode reads its own agents' folder.
      .filter((file) => path.posix.dirname(file) === ".claude/agents")
      .map((file) => path.posix.basename(file))
      .sort()
      .map((file) => [
        file,
        agentFor(
          file.slice(0, -".md".length),
          readFileSync(path.join(AGENTS_DIR, file), "utf8"),
        ),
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
        entry.name.endsWith(".md") &&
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
}
