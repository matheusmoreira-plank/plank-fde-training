import { Inngest } from "inngest";
import { config } from "@/lib/config";

// The client for Inngest, the workflow engine. The app serves its functions
// at /api/inngest and the engine runs them, step by step: Inngest's dev
// server on this machine (pnpm inngest), or Inngest Cloud on Vercel. Inngest
// switches to dev mode on INNGEST_DEV=1, but here no signing key means dev
// mode, so config.ts stays the one module that reads the environment and the
// tests need no setup.
export const inngest = new Inngest({
  id: "workbot",
  eventKey: config.inngest.eventKey,
  signingKey: config.inngest.signingKey,
  baseUrl: config.inngest.baseUrl,
  isDev: !config.inngest.signingKey,
});
