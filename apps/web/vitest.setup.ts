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
// so a change to content/customer.json, such as a new team, breaks no test
// that names a team or a document. customer.test.ts checks the deployed
// file itself, through vi.importActual, and the live suite runs on it.
vi.mock("@/lib/customer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/customer")>();
  const { default: fixture } =
    await import("@/lib/fixtures/fieldstone-customer.json");
  return { ...actual, customer: actual.parseCustomer(fixture) };
});
