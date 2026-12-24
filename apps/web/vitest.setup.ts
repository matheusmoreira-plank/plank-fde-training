import { fileURLToPath } from "node:url";

// The app reads its files from its own folder (content/, .data/), as next
// does. The root's `pnpm test` runs these tests from the repository's root,
// beside scripts/, so each test file starts in this folder. Run from the app,
// the folder is already right, and the change is skipped, as a worker thread
// (--pool=threads) can't make it.
const APP_DIR = fileURLToPath(new URL(".", import.meta.url)).replace(/\/$/, "");
if (process.cwd() !== APP_DIR) process.chdir(APP_DIR);
