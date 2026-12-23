import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Atomic design, lowest layer first. A layer may import from its own layer
// or below; pages (src/app) sit above all of them.
const layers = ["atoms", "molecules", "organisms", "templates"];

const layerBoundaries = layers.map((layer, index) => {
  const above = layers.slice(index + 1);
  return {
    files: [`src/components/${layer}/**`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...(above.length > 0
              ? [
                  {
                    group: above.flatMap((name) => [
                      `@/components/${name}`,
                      `../${name}`,
                    ]),
                    message: `${layer} may import only from its own layer or below (atoms < molecules < organisms < templates).`,
                  },
                ]
              : []),
            {
              group: [
                "@/app",
                "@/inngest",
                "@/lib/config",
                "@/lib/db",
                "@/lib/document-store",
                "@/lib/inbox",
                "@/lib/memory",
                "@/lib/notify",
                "@/lib/recordings",
                "@/lib/reports",
                "@/lib/requests",
              ],
              message:
                "Components get data and config as props from pages (src/app).",
            },
          ],
        },
      ],
    },
  };
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...layerBoundaries,
  {
    files: ["src/**"],
    ignores: ["src/lib/config.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[object.name='process'][property.name='env']",
          message:
            "Read environment variables only in src/lib/config.ts and import config instead.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
