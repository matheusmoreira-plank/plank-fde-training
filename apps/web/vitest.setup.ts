import { fileURLToPath } from "node:url";
import { vi } from "vitest";

// The app finds its files from process.cwd() (content/, .data/), since next
// runs it from its own folder and traces those paths for the deploy. The
// root's `pnpm test` runs these tests from the repository's root, beside
// scripts/, so the tests report the app's folder as their working one. A
// worker thread (--pool=threads) can't change folder, but can be told this;
// the tests' other files resolve from import.meta.
const APP_DIR = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");
process.cwd = () => APP_DIR;

// The tests run on a fixed customer, the first one's configuration as it was
// when the code began to read it (src/lib/fixtures/fieldstone-customer.json),
// so a change to content/customer.json, such as a renamed assistant or a
// filing rule, breaks no test that names a team or a document. The deployed
// file's other teams are added after the fixture's, so its content, such as
// a policy owned by a new team, still parses. customer.test.ts checks the
// deployed file and its content itself, through vi.importActual, as
// system-prompt.test.ts does its prompt. The live suite runs on this setup
// too (vitest.live.config.mts), and pnpm eval measures the deployed file.
vi.mock("@/lib/customer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/customer")>();
  const { default: file } =
    await import("@/lib/fixtures/fieldstone-customer.json");
  const fixture = actual.parseCustomer(file);
  const known = new Set(fixture.teams.map((team) => team.id));
  return {
    ...actual,
    customer: {
      ...fixture,
      teams: [
        ...fixture.teams,
        ...actual.customer.teams.filter((team) => !known.has(team.id)),
      ],
    },
  };
});
