// pnpm generate [--check]: writes the files WorkBot generates from its
// descriptions (src/lib/generated-files.ts), formatted with the
// repository's Prettier, and removes the generated files no description
// asks for. With --check, it writes nothing, and fails when a file differs
// from what it would write, or has no description, as after a hand edit.
// pnpm check runs it first.
import { generate } from "../src/lib/generated-files";

const check = process.argv.includes("--check");

async function main() {
  const problems = await generate(process.cwd(), { check });
  if (problems.length > 0) {
    console.error(
      `pnpm generate --check: ${problems.join("; ")}. Run pnpm generate, and edit the description, not the file.`,
    );
    process.exitCode = 1;
  } else if (check) {
    console.log("Every generated file matches its description.");
  }
}

void main();
