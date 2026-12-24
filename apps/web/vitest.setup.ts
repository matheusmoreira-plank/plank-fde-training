import { fileURLToPath } from "node:url";

// The app finds its files from process.cwd() (content/, .data/), since next
// runs it from its own folder and traces those paths for the deploy. The
// root's `pnpm test` runs these tests from the repository's root, beside
// scripts/, so the tests report the app's folder as their working one. A
// worker thread (--pool=threads) can't change folder, but can be told this;
// the tests' other files resolve from import.meta.
const APP_DIR = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");
process.cwd = () => APP_DIR;
