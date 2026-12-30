import { createUser, issueKey } from "../src/lib/auth";
import { closeDatabase, query } from "../src/lib/db";

// `pnpm load [--url http://localhost:3000] [--minutes 15]`: floods the
// document queue on purpose (Day 33), against a running app and its
// Inngest engine, with the small model reading every document. A noisy
// integration sends 300 documents first, 100 of them PDFs the provider
// rejects; 4 other senders send 50 each after it. It counts, per sender,
// what was sent, read, failed and dead-lettered, and the time from sending
// to done; waiting for a reviewer counts as done, as for the queue it is.
// Each sender is a service user made for the run, with a key it never
// prints.

const flags = process.argv.slice(2);
const flag = (name: string, fallback: string) => {
  const at = flags.indexOf(name);
  return at >= 0 ? (flags[at + 1] ?? fallback) : fallback;
};
const BASE = flag("--url", "http://localhost:3000").replace(/\/+$/, "");
const MINUTES = Number(flag("--minutes", "15"));

const DONE = new Set(["stored", "awaiting_review", "rejected", "expired"]);
const TERMINAL = new Set([...DONE, "failed"]);

type Sender = {
  label: string;
  id: string;
  key: string;
  sent: { id: string; at: number; broken: boolean }[];
};

// A short document of the kinds WorkBot reads, numbered so none repeats.
function text(sender: string, n: number): string {
  return n % 2 === 0
    ? `From: buyer${n}@${sender}.example\nTo: support@fieldstone.example\nSubject: Order ${1000 + n} arrived late\n\nHi, order ${1000 + n} arrived 3 days late. Can you tell me why? Thanks.`
    : `INVOICE INV-${sender.toUpperCase()}-${n}\nFrom: ${sender} Supplies Ltd\nDate: 2026-12-01\nDue: 2026-12-31\nOffice paper, 10 boxes at 24.00 USD: 240.00 USD\nTotal due: 240.00 USD`;
}

// Bytes that open as a PDF and are none: the provider rejects them.
const BROKEN = new TextEncoder().encode(
  "%PDF-1.7\n1 0 obj << /Type /Catalog >> broken beyond repair\n%%EOF",
);

async function send(sender: Sender, n: number, broken: boolean) {
  const at = Date.now();
  let response: Response;
  if (broken) {
    const form = new FormData();
    form.set(
      "document",
      new File([BROKEN], `broken-${n}.pdf`, { type: "application/pdf" }),
    );
    response = await fetch(`${BASE}/api/documents`, {
      method: "POST",
      headers: { authorization: `Bearer ${sender.key}` },
      body: form,
    });
  } else {
    response = await fetch(`${BASE}/api/documents`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${sender.key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ text: text(sender.label, n) }),
    });
  }
  if (response.status !== 202) {
    throw new Error(`${sender.label}'s document ${n} got ${response.status}.`);
  }
  const { id } = (await response.json()) as { id: string };
  sender.sent.push({ id, at, broken });
}

async function main() {
  const started = Date.now();
  const make = async (label: string): Promise<Sender> => {
    const user = await createUser({
      name: `Load test ${label}`,
      role: "agent",
      kind: "service",
    });
    const { key } = await issueKey(user.id);
    return { label, id: user.id, key, sent: [] };
  };
  const noisy = await make("noisy");
  const others = await Promise.all(
    ["alder", "birch", "cedar", "dogwood"].map(make),
  );

  // The noisy integration first: 300, every third a broken PDF.
  for (let n = 1; n <= 300; n++) await send(noisy, n, n % 3 === 0);
  // Then the others, 50 each, interleaved.
  for (let n = 1; n <= 50; n++) {
    await Promise.all(others.map((sender) => send(sender, n, false)));
  }
  console.error(
    `Sent 500 documents in ${Math.round((Date.now() - started) / 1000)} s.`,
  );

  const finished = new Map<string, number>();
  const deadline = Date.now() + MINUTES * 60_000;
  const all = [noisy, ...others];
  for (;;) {
    const rows = await query(
      `select id, status from inbox where uploader = any($1::text[])`,
      [all.map((sender) => sender.id)],
    );
    for (const row of rows) {
      if (TERMINAL.has(String(row.status)) && !finished.has(String(row.id))) {
        finished.set(String(row.id), Date.now());
      }
    }
    if (finished.size >= 500 || Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }

  const statuses = new Map(
    (
      await query(
        `select id, status from inbox where uploader = any($1::text[])`,
        [all.map((sender) => sender.id)],
      )
    ).map((row) => [String(row.id), String(row.status)]),
  );
  const letters = await query(
    `select owner, event #>> '{data,id}' as document from dead_letters
     where owner = any($1::text[])`,
    [all.map((sender) => sender.id)],
  );
  console.log(
    "| Sender | Sent | Done | Failed | Dead letters | Broken in the dead letters | Still running | Last done, s after the first send |",
  );
  console.log("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const sender of all) {
    const status = (id: string) => statuses.get(id) ?? "missing";
    const done = sender.sent.filter((doc) => DONE.has(status(doc.id)));
    const failed = sender.sent.filter((doc) => status(doc.id) === "failed");
    const running = sender.sent.filter((doc) => !TERMINAL.has(status(doc.id)));
    const own = letters.filter((letter) => letter.owner === sender.id);
    const broken = new Set(
      sender.sent.filter((doc) => doc.broken).map((doc) => doc.id),
    );
    const lettersBroken = own.filter((letter) =>
      broken.has(String(letter.document)),
    ).length;
    const last = Math.max(
      0,
      ...sender.sent.map((doc) => (finished.get(doc.id) ?? 0) - started),
    );
    console.log(
      `| ${sender.label} | ${sender.sent.length} | ${done.length} | ${failed.length} | ${own.length} | ${lettersBroken} of ${broken.size} | ${running.length} | ${Math.round(last / 1000)} |`,
    );
  }
  const lost = [...all.flatMap((sender) => sender.sent)].filter(
    (doc) => !statuses.has(doc.id),
  ).length;
  console.log(
    `\nLost: ${lost}. Whole run: ${Math.round((Date.now() - started) / 1000)} s.`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
