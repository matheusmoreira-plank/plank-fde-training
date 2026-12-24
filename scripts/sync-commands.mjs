// Writes OpenCode's commands from Claude Code's skills: one
// .opencode/commands/<skill>.md per .claude/skills/<skill>/SKILL.md, so a
// person can run /<skill> in either CLI. Run pnpm sync:commands whenever a
// skill changes; scripts/agent-config.test.ts fails until the commands match.
import {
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
export const COMMANDS_DIR = path.join(ROOT, ".opencode", "commands");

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
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(skill);
  if (match === null) throw new Error(`${source} has no front matter.`);
  const [, frontMatter, body] = match;
  const description = /^description: (.+)$/m.exec(frontMatter)?.[1];
  if (description === undefined) {
    throw new Error(`${source} has no description.`);
  }
  return [
    "---",
    `# Written by scripts/sync-commands.mjs from ${source}.`,
    "# Edit the skill, then run pnpm sync:commands.",
    `description: ${description}`,
    "---",
    "",
    body.trimStart().replaceAll("${CLAUDE_PROJECT_DIR}", "."),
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

// Rewrites the folder, so a skill that was removed loses its command too.
export function syncCommands() {
  rmSync(COMMANDS_DIR, { recursive: true, force: true });
  mkdirSync(COMMANDS_DIR, { recursive: true });
  const written = commands();
  for (const [file, text] of written) {
    writeFileSync(path.join(COMMANDS_DIR, file), text);
  }
  return [...written.keys()];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = syncCommands();
  console.log(`Wrote ${files.length} commands: ${files.join(", ")}`);
}
