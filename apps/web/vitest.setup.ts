import { fileURLToPath } from "node:url";

// The app reads its files from its own folder (content/, .data/), as next
// does. The root's `pnpm test` runs these tests from the repository's root,
// beside scripts/, so each test file starts in this folder.
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
