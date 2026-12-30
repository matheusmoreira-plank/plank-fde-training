// pnpm rule "<what the rule should do>" [--approve]: the model proposes one
// rule in the rule language (src/lib/rule-proposal.ts), checked by the
// parser, and this prints it with what it would change on up to 100 stored
// records of its kind. With --approve, it then asks here, at a terminal,
// before it appends the rule to the customer's rules file and regenerates
// the rules WorkBot reads. Without a terminal to ask, nothing is written.
import { createInterface } from "node:readline/promises";
import path from "node:path";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

async function main() {
  const args = process.argv.slice(2);
  const approving = args.includes("--approve");
  const ask = args
    .filter((arg) => arg !== "--approve")
    .join(" ")
    .trim();
  if (!ask) {
    console.error('Usage: pnpm rule "<what the rule should do>" [--approve]');
    process.exitCode = 1;
    return;
  }
  const { config } = await import("../src/lib/config");
  const { customer } = await import("../src/lib/customer");
  const { closeDatabase } = await import("../src/lib/db");
  const { generate } = await import("../src/lib/generated-files");
  const { approve, dryRun, proposeRule, storedRecords } =
    await import("../src/lib/rule-proposal");
  const { rules } = await import("../src/lib/rules");
  const { modelFor } = await import("../src/lib/routing");
  const { TENANTS } = await import("../src/lib/trace-model");
  const { withTrace } = await import("../src/lib/tracing");

  try {
    const proposal = await withTrace(
      { tenant: TENANTS.terminal, name: "rule" },
      () =>
        proposeRule(ask, {
          model: modelFor("generate"),
          of: customer,
          table: rules,
        }),
    );
    console.log(`The proposed rule:\n${proposal.line}\n`);
    const records = await storedRecords(proposal.rule.on);
    const changed = dryRun(proposal.rule, records);
    console.log(
      `On ${records.length} stored ${proposal.rule.on} records, it would change ${changed.length}:`,
    );
    for (const { record, changes, flags } of changed) {
      const what = [
        ...changes.map(
          (change) =>
            `${change.field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`,
        ),
        ...flags.map((flag) => `flag ${flag}`),
      ].join(", ");
      const name = String(
        record.title ?? record.name ?? record.number ?? record.key,
      );
      console.log(
        `- ${record.key ? `#${String(record.key)} ` : ""}${name}: ${what}`,
      );
    }
    if (!approving) {
      console.log(
        "\nRun it with --approve to add a rule after reading what it changes.",
      );
      return;
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      console.log("\nNo terminal to ask, so nothing was added.");
      return;
    }
    const file = path.join("content", "customers", `${config.customer}.rules`);
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const answer = await prompt.question(`\nAdd it to ${file}? y/N `);
    prompt.close();
    if (!/^y(es)?$/i.test(answer.trim())) {
      console.log("Nothing was added.");
      return;
    }
    await approve(proposal.rule, path.join(process.cwd(), file));
    await generate(process.cwd());
    console.log(
      `Added to ${file}, and the rules WorkBot reads were regenerated.`,
    );
  } finally {
    await closeDatabase();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
