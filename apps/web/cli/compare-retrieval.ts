import { generateText } from "ai";
import { aiModel, modelOf } from "../src/lib/routing";
import { costOf } from "../src/lib/providers";
import { customer } from "../src/lib/customer";
import { closeDatabase } from "../src/lib/db";
import { voyageEmbedder } from "../src/lib/embeddings";
import { type Agent, investigate } from "../src/lib/investigate";
import { find, getDocument, chunksOf } from "../src/lib/knowledge";

// `pnpm compare:retrieval`: answers 10 questions over the knowledge base
// twice, both on the small model, so the comparison measures retrieval, not
// model size. Top-5 pastes the 5 best chunks into one call; the research
// analyst asks its knowledge specialist, which explores with find, ls, cat
// and grep. Each answer comes with its tokens, and each row ends with what
// both answers cost.

// Anthropic's small model, whatever the routing table says, so both runs use
// it.
const { provider: PROVIDER, id: MODEL } = modelOf("anthropic/small");

function small() {
  return aiModel(PROVIDER, MODEL);
}

const QUESTIONS = [
  "Can a support agent approve a $400 refund on their own?",
  "How long does a refund take to show up on a customer's card?",
  "By when must a supplier invoice be approved to be paid in Friday's payment run?",
  "How many unused days of annual leave carry over, and by when must I use them?",
  "When does a new employee start getting the wellbeing allowance, how much is it, and how long is that wait?",
  "If my laptop breaks while I work from home, how quickly do I get a loan laptop, and how often are laptops replaced?",
  "What does the Enterprise plan cost per user per month on annual billing, and what monthly uptime does it commit to?",
  "On a SEV1, how often must responders report in the incident call, and on which day is the postmortem draft shared?",
  "What allowances does a remote worker get for a desk, a chair and their internet connection?",
  "How long are backups of work files kept, and how long are support tickets kept?",
];

const TOP5_INSTRUCTIONS = `You answer an employee's question from the 5 knowledge base sections below, and nothing else. Answer in one to three sentences, with every figure exactly as the sections give it, and cite the path of each section you used in brackets, such as [${customer.examples.section}]. When the sections don't answer the question, say so.`;

type Answer = {
  text: string;
  tokens: number;
  // At the model's published price.
  dollars: number;
  detail: string;
};

async function topFive(question: string): Promise<Answer> {
  const { mode, hits } = await find(question, voyageEmbedder(), undefined, 5);
  // The chunks whole, as a one-shot retrieval would paste them.
  const sections = await Promise.all(
    hits.map(async (hit) => {
      const document = await getDocument(hit.path);
      const chunk = document
        ? chunksOf(document).find((entry) => entry.heading === hit.heading)
        : undefined;
      return `[${hit.path}#${hit.heading}] (${hit.title})\n${chunk?.body ?? hit.excerpt}`;
    }),
  );
  const { text, usage } = await generateText({
    model: small(),
    instructions: TOP5_INSTRUCTIONS,
    prompt: `Question: ${question}\n\n${sections.join("\n\n")}`,
    maxOutputTokens: 600,
  });
  const spent = {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
  };
  return {
    text: text.trim(),
    tokens: spent.inputTokens + spent.outputTokens,
    dollars: costOf(MODEL, spent),
    detail: `by ${mode}: ${hits.map((hit) => `${hit.path}#${hit.heading}`).join("; ")}`,
  };
}

async function agent(question: string): Promise<Answer> {
  let tokens = 0;
  const { report, log, total } = await investigate(
    question,
    { analyst: small(), specialist: small() },
    {
      // The knowledge base alone, as top-5 has.
      web: false,
      on: {
        spend: (usage) => {
          tokens += usage.inputTokens + usage.outputTokens;
        },
      },
    },
  );
  const calls = (agent: Agent) =>
    log
      .flatMap((entry) =>
        entry.kind === "tool" && entry.agent === agent ? [entry.name] : [],
      )
      .join(", ");
  return {
    text: report.trim(),
    tokens,
    dollars: total,
    detail: `analyst: ${calls("analyst")}; knowledge: ${calls("knowledge")}`,
  };
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `     ${line}`)
    .join("\n");
}

// Dollars to the hundredth of a cent, since a top-5 answer costs less than
// one.
function dollars(amount: number): string {
  return `$${amount.toFixed(4)}`;
}

async function main(): Promise<void> {
  const totals = { top5: 0, agent: 0, top5Dollars: 0, agentDollars: 0 };
  for (const [index, question] of QUESTIONS.entries()) {
    const [one, two] = await Promise.all([topFive(question), agent(question)]);
    totals.top5 += one.tokens;
    totals.agent += two.tokens;
    totals.top5Dollars += one.dollars;
    totals.agentDollars += two.dollars;
    console.log(`\n${index + 1}. ${question}`);
    console.log(
      `   Top-5, ${one.tokens.toLocaleString("en-US")} tokens (${one.detail}):`,
    );
    console.log(indent(one.text));
    console.log(
      `   Analyst, ${two.tokens.toLocaleString("en-US")} tokens (${two.detail}):`,
    );
    console.log(indent(two.text));
    console.log(
      `   Cost: top-5 ${dollars(one.dollars)}, analyst ${dollars(two.dollars)}`,
    );
  }
  console.log(
    `\nTotal: top-5 ${totals.top5.toLocaleString("en-US")} tokens and ${dollars(totals.top5Dollars)}, analyst ${totals.agent.toLocaleString("en-US")} tokens and ${dollars(totals.agentDollars)} (${(totals.agent / totals.top5).toFixed(1)} times the tokens).`,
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
