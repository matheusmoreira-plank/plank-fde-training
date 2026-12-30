import { z } from "zod";
import { modelFor } from "../src/lib/routing";
import { scrape } from "../src/lib/scrape";
import { checkUrl } from "../src/lib/web";
import { asOperator } from "../src/lib/acting";

// A terminal program's tools act as the operator, an admin (src/lib/acting.ts).
asOperator();

// `pnpm scrape <url> [--pages n]`: reads a supplier's page, or a listing of
// suppliers, on the provider's small model, and prints a record for each
// supplier as JSON. Each value stays as the page writes it, and is null where
// the page doesn't say. With --pages, it follows the next link that many
// pages.

const Supplier = z.object({
  name: z.string().describe("The supplier's name, as the page writes it."),
  hours: z
    .string()
    .nullable()
    .describe(
      "Opening or service hours exactly as written, such as 'Mon–Fri 8am–6pm', with every day the page gives in one string. Null when the page doesn't state them.",
    ),
  services: z
    .array(z.string())
    .nullable()
    .describe(
      "Each service or product the supplier offers, in the page's words. Null when the page lists none.",
    ),
  prices: z
    .array(z.string())
    .nullable()
    .describe(
      "Each price the page states, with what it is for, as written, such as 'Same-day courier: from $25'. Null when the page states none.",
    ),
  contact: z
    .string()
    .nullable()
    .describe(
      "How to reach the supplier, as written: phone, email or address, joined with '; ' when there are several. Null when the page gives none.",
    ),
});

const USAGE = "Usage: pnpm scrape <url> [--pages n]";

// Null means --help was asked for.
function parse(args: string[]): { url: string; pages: number } | null {
  let url: string | undefined;
  let pages = 1;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      return null;
    } else if (arg === "--pages") {
      pages = Number(args[++index]);
      if (!Number.isInteger(pages) || pages < 1 || pages > 20) {
        throw new Error(`--pages takes a whole number from 1 to 20. ${USAGE}`);
      }
    } else if (!url && !arg.startsWith("--")) {
      url = arg;
    } else {
      throw new Error(`Unexpected "${arg}". ${USAGE}`);
    }
  }
  if (!url) throw new Error(USAGE);
  checkUrl(url);
  return { url, pages };
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

async function main(): Promise<void> {
  const parsed = parse(process.argv.slice(2));
  if (!parsed) {
    console.log(USAGE);
    return;
  }
  const { url, pages } = parsed;
  const result = await scrape(url, Supplier, modelFor("read"), {
    pages,
  });
  console.log(JSON.stringify(result.items, null, 2));
  const read = result.pages
    .map((page) => `${page.url} (${page.items})`)
    .join(", ");
  const tokens = result.usage.inputTokens + result.usage.outputTokens;
  console.error(
    `\n${count(result.items.length, "record")} from ${count(result.pages.length, "page")}: ${read}. ${tokens.toLocaleString("en-US")} tokens.`,
  );
}

// tsx runs this file as CommonJS, which has no top-level await.
main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
