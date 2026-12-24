import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

// The repository's own tooling in scripts/. Each app lints itself with the
// config in its own folder.
export default defineConfig([
  {
    files: ["scripts/**/*.{mjs,ts}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
  },
]);
