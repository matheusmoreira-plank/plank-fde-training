// The only module that reads process.env (ESLint enforces this). Vercel sets
// VERCEL_ENV and VERCEL_GIT_COMMIT_SHA at build time and at runtime; locally
// neither is set, so both fall back to values that say "not deployed".
// DATABASE_URL is a postgres:// URL, memory:// in the tests, or unset for the
// embedded database (see src/lib/db.ts).

const ENVIRONMENTS = ["production", "preview", "development"] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

function readEnvironment(value: string | undefined): Environment {
  return (
    ENVIRONMENTS.find((environment) => environment === value) ?? "development"
  );
}

export const config = {
  environment: readEnvironment(process.env.VERCEL_ENV),
  commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "local",
  databaseUrl: process.env.DATABASE_URL || undefined,
};
