import { config } from "../src/lib/config";
import { postgresBackplane, startRealtime } from "../src/lib/realtime";

// `pnpm realtime`: the WebSocket server for live calls (src/lib/realtime.ts),
// on PORT (3301 by default), with Postgres's LISTEN and NOTIFY as the
// backplane, so several instances serve one set of calls. It runs in a
// container or on a machine, not in a function: a call outlasts a
// function's connection (docs/execution.md). Staff tokens are checked with
// REALTIME_SECRET, the one the app signs with.

async function main() {
  const url = config.databaseUrl;
  if (!url?.startsWith("postgres")) {
    throw new Error(
      "The realtime server's backplane is Postgres: set DATABASE_URL to a postgres:// URL.",
    );
  }
  if (!config.realtime.secret) {
    console.warn("No REALTIME_SECRET: staff can't connect, only callers.");
  }
  const server = await startRealtime({
    port: config.realtime.port,
    backplane: postgresBackplane(url, config.customer),
    secret: config.realtime.secret,
  });
  console.log(`The realtime server listens on ws://localhost:${server.port}.`);
  // A platform stops an instance with SIGTERM before it kills it. Nothing
  // here needs finishing, as a call's page reopens its socket on another
  // instance, so it exits at once: a restart takes a second, not the
  // platform's grace period.
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => void server.close().then(() => process.exit(0)));
}

// tsx runs this file as CommonJS, which has no top-level await. A server
// that can't start exits, so its platform restarts it, rather than linger
// with a pool open and no socket listening.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exit(1);
});
