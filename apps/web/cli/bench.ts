import { createUser, issueKey } from "../src/lib/auth";
import { closeDatabase } from "../src/lib/db";
import { TEAMS } from "../src/lib/request-model";

// `pnpm bench [--url http://localhost:3000] [--workers 4,8,16,32] [--seconds 30] [--all]`:
// a load test of the requests API on a running deployment (Day 36). At each
// level, that many workers each create a request and list the requests, in
// a loop, for --seconds. A level breaks when over 1% of its calls fail, its
// p95 passes 2 seconds, or it does fewer calls a second than the level
// before, as more workers doing less is a resource given out; the bench
// stops there, unless --all. Each
// round of the 10-times test runs it once, fixes what broke, and runs it
// again (docs/isolation.md). It runs as a service user made for the run,
// with a key it never prints, so it needs the deployment's DATABASE_URL.

const flags = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const at = flags.indexOf(name);
  return at >= 0 ? (flags[at + 1] ?? fallback) : fallback;
};
const BASE = flag("--url", "http://localhost:3000").replace(/\/+$/, "");
const LEVELS = flag("--workers", "4,8,16,32").split(",").map(Number);
const SECONDS = Number(flag("--seconds", "30"));
const ALL = flags.includes("--all");

if (LEVELS.some((level) => !Number.isInteger(level) || level < 1)) {
  throw new Error("--workers is a list of whole numbers, such as 4,8,16.");
}

type Call = { kind: "create" | "list"; ms: number; ok: boolean; bytes: number };

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

async function timed(
  kind: Call["kind"],
  send: () => Promise<Response>,
): Promise<Call> {
  const at = performance.now();
  try {
    const response = await send();
    const body = await response.arrayBuffer();
    return {
      kind,
      ms: performance.now() - at,
      ok: response.ok,
      bytes: body.byteLength,
    };
  } catch {
    return { kind, ms: performance.now() - at, ok: false, bytes: 0 };
  }
}

async function level(
  workers: number,
  key: string,
): Promise<{ calls: Call[]; seconds: number }> {
  const calls: Call[] = [];
  const began = performance.now();
  const until = Date.now() + SECONDS * 1000;
  const headers = {
    authorization: `Bearer ${key}`,
    "content-type": "application/json",
  };
  let n = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (Date.now() < until) {
        const title = `Bench request ${++n}`;
        calls.push(
          await timed("create", () =>
            fetch(`${BASE}/api/requests`, {
              method: "POST",
              headers,
              body: JSON.stringify({ title, team: TEAMS[0] }),
              signal: AbortSignal.timeout(30_000),
            }),
          ),
        );
        calls.push(
          await timed("list", () =>
            fetch(`${BASE}/api/requests`, {
              headers,
              signal: AbortSignal.timeout(30_000),
            }),
          ),
        );
      }
    }),
  );
  // A level runs past its seconds by its last calls, so its rates are
  // over the time it took.
  return { calls, seconds: (performance.now() - began) / 1000 };
}

async function main() {
  const user = await createUser({
    name: "Bench",
    role: "agent",
    kind: "service",
  });
  const { key } = await issueKey(user.id);
  console.log(
    `Benching ${BASE} for ${SECONDS} s a level, at ${LEVELS.join(", ")} workers.\n`,
  );
  console.log(
    "| Workers | Calls/s | Creates/s | p50 ms | p95 ms | Failed | KB a list |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- |");
  let previous = 0;
  for (const workers of LEVELS) {
    const { calls, seconds } = await level(workers, key);
    const ms = calls.map((call) => call.ms);
    const failed = calls.filter((call) => !call.ok).length;
    const creates = calls.filter((call) => call.kind === "create" && call.ok);
    const lists = calls.filter((call) => call.kind === "list" && call.ok);
    const listKb =
      lists.length === 0
        ? 0
        : lists.reduce((sum, call) => sum + call.bytes, 0) /
          lists.length /
          1024;
    const p95 = percentile(ms, 0.95);
    const rate = calls.length / seconds;
    console.log(
      `| ${workers} | ${rate.toFixed(1)} | ${(creates.length / seconds).toFixed(1)} | ${Math.round(percentile(ms, 0.5))} | ${Math.round(p95)} | ${failed} of ${calls.length} | ${listKb.toFixed(0)} |`,
    );
    const broke =
      failed > calls.length * 0.01
        ? `${failed} of ${calls.length} calls failed`
        : p95 > 2_000
          ? `the p95 reached ${Math.round(p95)} ms`
          : rate < previous
            ? `more workers did less, ${rate.toFixed(1)} calls/s against ${previous.toFixed(1)}`
            : undefined;
    previous = rate;
    if (broke) {
      console.log(`\nBroke at ${workers} workers: ${broke}.`);
      if (!ALL) return;
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
