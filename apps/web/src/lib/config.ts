// The only module that reads process.env (ESLint enforces this). Vercel sets
// VERCEL_ENV and VERCEL_GIT_COMMIT_SHA at build time and at runtime; locally
// neither is set, so both fall back to values that say "not deployed".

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
};
