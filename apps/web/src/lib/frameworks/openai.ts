import {
  Agent,
  handoff,
  type HandoffInputData,
  type InputGuardrail,
  MaxTurnsExceededError,
  Runner,
  tool as agentTool,
} from "@openai/agents";
import { aisdk } from "@openai/agents-extensions/ai-sdk";
import { type LanguageModel, wrapLanguageModel } from "ai";
import {
  MAX_STEPS,
  Meter,
  RESEARCH_INSTRUCTIONS,
  type ResearchResult,
} from "@/lib/frameworks/researcher";
import {
  type Finding,
  Notebook,
  researchTools,
  type ResearchToolsOptions,
} from "@/lib/frameworks/tools";
import { runTool, type Tool } from "@/lib/tool";

// The research agent on the OpenAI Agents SDK, as 2 agents: a Researcher
// that searches, reads and saves, and hands the conversation off to a
// Writer that writes the report. An input guardrail holds the research
// desk's remit as code, and refuses a question outside it before any model
// call. The SDK runs on the same Anthropic model as the other frameworks,
// through its AI SDK adapter.

// The research desk's remit: a question must name one of these subjects.
export const REMIT = [
  "order",
  "shipping",
  "delivery",
  "refund",
  "chargeback",
  "invoice",
  "payment",
  "billing",
  "vendor",
  "supplier",
  "expense",
  "reimbursement",
  "travel",
  "hotel",
  "subscription",
  "plan",
  "support",
  "ticket",
  "incident",
  "retention",
] as const;

// A subject's plural: "deliveries", "refunds". No subject ends in s, x, ch
// or sh, so none takes "es".
function pluralOf(subject: string): string {
  return subject.endsWith("y") ? `${subject.slice(0, -1)}ies` : `${subject}s`;
}

// The remit's subjects a text names, each as a whole word, as written or in
// its plural, so "plans" counts and "planet" and "planes" don't.
export function remitOf(text: string): string[] {
  const lower = text.toLowerCase();
  return REMIT.filter((subject) =>
    [subject, pluralOf(subject)].some((form) =>
      new RegExp(`\\b${form}\\b`).test(lower),
    ),
  );
}

// The subjects with another everyday sense, as "the order of the planets",
// "plan a party" or "water retention": one alone doesn't place a question
// in the remit. The guardrail reads words, not meaning, so a word in
// another sense beside a second subject still passes; what it keeps off is
// a question that names no subject, or only one of these.
const AMBIGUOUS: readonly string[] = [
  "order",
  "delivery",
  "travel",
  "plan",
  "support",
  "ticket",
  "incident",
  "retention",
];

// Whether a question is the research desk's: it names a subject with no
// other sense, such as a refund or an invoice, or 2 subjects together, as
// "plans" and "support" in a question about plans with priority support.
export function withinRemit(subjects: readonly string[]): boolean {
  return (
    subjects.length >= 2 ||
    subjects.some((subject) => !AMBIGUOUS.includes(subject))
  );
}

// The remit as an input guardrail. It runs before the Researcher's first
// call rather than beside it, so a question it refuses costs no call, and
// the run throws InputGuardrailTripwireTriggered.
export const remitGuardrail: InputGuardrail = {
  name: "research_desk_remit",
  runInParallel: false,
  execute: async ({ input }) => {
    // A list of items, which this runner never passes, is read as its JSON.
    const subjects = remitOf(
      typeof input === "string" ? input : JSON.stringify(input),
    );
    return { tripwireTriggered: !withinRemit(subjects), outputInfo: subjects };
  },
};

// The shared instructions, with the handoff: a small model otherwise writes
// the report itself rather than transfer.
const RESEARCHER_INSTRUCTIONS = `${RESEARCH_INSTRUCTIONS}

You have no write_report. When the findings answer the question, or the sources hold no more, call transfer_to_Writer, and the Writer writes the report from your findings. Don't write the report in a message. With no finding saved, don't transfer: say in one line that the sources don't answer the question.`;

const WRITER_INSTRUCTIONS = `You write the report that answers the question, from the researcher's saved findings only, with write_report: a few short paragraphs, each fact followed by its [source]. Say plainly what the findings don't cover.`;

const MAX_OUTPUT_TOKENS = 3_000;

// The conversation the Writer gets, without the Researcher's thinking.
// Anthropic signs a thinking block to the system prompt and tools of the
// call that made it, and refuses it in a call with others ("The `system`
// prompt and the `tools` list both differ"), and the Writer has its own.
function withoutReasoning(data: HandoffInputData): HandoffInputData {
  return {
    ...data,
    inputHistory:
      typeof data.inputHistory === "string"
        ? data.inputHistory
        : data.inputHistory.filter((item) => item.type !== "reasoning"),
    preHandoffItems: data.preHandoffItems.filter(
      (item) => item.type !== "reasoning_item",
    ),
    newItems: data.newItems.filter((item) => item.type !== "reasoning_item"),
  };
}

function listed(findings: readonly Finding[]): string {
  return (
    findings
      .map(
        (finding, index) => `${index + 1}. ${finding.text} [${finding.source}]`,
      )
      .join("\n") || "(none)"
  );
}

export type OpenAIRunOptions = {
  topic: string;
  question: string;
  model: LanguageModel;
  tools?: ResearchToolsOptions;
};

export type OpenAIResult = ResearchResult & {
  // The agent that ended the run: the Writer, when the Researcher handed off.
  lastAgent: string | undefined;
};

export async function runOpenAI({
  topic,
  question,
  model,
  tools: toolOptions,
}: OpenAIRunOptions): Promise<OpenAIResult> {
  const started = Date.now();
  const notebook = new Notebook();
  const tools = researchTools(notebook, toolOptions);
  // The research tools' calls as the model asks for them, before the SDK
  // checks their input, as the other frameworks count them; a handoff isn't
  // one.
  let toolCalls = 0;
  const toolNames = new Set(tools.map((entry) => entry.name));
  const agentTools = (names: string[]) =>
    tools
      .filter((entry: Tool) => names.includes(entry.name))
      .map((entry) =>
        agentTool({
          name: entry.name,
          description: entry.description,
          parameters: entry.input,
          execute: async (input) =>
            (await runTool(tools, entry.name, input)).result,
        }),
      );

  // Each model call's usage, from the AI SDK's side of the adapter, so a run
  // that ends at the turn limit is counted too. The runner doesn't stream.
  if (typeof model === "string") {
    throw new Error("The OpenAI Agents SDK's adapter needs a model object.");
  }
  // At the run's model's prices, which needn't be Haiku's.
  const meter = new Meter(model.modelId);
  const agentModel = aisdk(
    wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        async wrapGenerate({ doGenerate }) {
          const result = await doGenerate();
          toolCalls += result.content.filter(
            (part) => part.type === "tool-call" && toolNames.has(part.toolName),
          ).length;
          meter.add({
            inputTokens: result.usage.inputTokens.total ?? 0,
            outputTokens: result.usage.outputTokens.total ?? 0,
            cacheReadTokens: result.usage.inputTokens.cacheRead ?? 0,
            cacheWriteTokens: result.usage.inputTokens.cacheWrite ?? 0,
          });
          return result;
        },
      },
    }),
  );

  const writer = new Agent({
    name: "Writer",
    handoffDescription: "Writes the report from the saved findings.",
    instructions: () =>
      `${WRITER_INSTRUCTIONS}\n\nThe findings:\n${listed(notebook.findings)}`,
    model: agentModel,
    tools: agentTools(["write_report"]),
    // Made to call write_report on every turn, so a refused report is
    // written again rather than answered in a message, and done once it is
    // saved. With no finding, write_report refuses every report, so the
    // Writer stops after its first try rather than at the turn limit.
    modelSettings: { toolChoice: "write_report", maxTokens: MAX_OUTPUT_TOKENS },
    resetToolChoice: false,
    toolUseBehavior: () =>
      notebook.report !== undefined
        ? {
            isFinalOutput: true,
            isInterrupted: undefined,
            finalOutput: notebook.report,
          }
        : notebook.findings.length === 0
          ? {
              isFinalOutput: true,
              isInterrupted: undefined,
              finalOutput: "No finding was saved, so there is no report.",
            }
          : { isFinalOutput: false, isInterrupted: undefined },
  });
  const researcher = new Agent({
    name: "Researcher",
    instructions: RESEARCHER_INSTRUCTIONS,
    model: agentModel,
    tools: agentTools(["web_search", "read_url", "save_finding"]),
    // Offered on every call, as Anthropic binds the Researcher's thinking
    // to its tool list, and a list that grew mid-run would void it.
    handoffs: [handoff(writer, { inputFilter: withoutReasoning })],
    inputGuardrails: [remitGuardrail],
    modelSettings: { maxTokens: MAX_OUTPUT_TOKENS },
  });

  // WorkBot traces each model call itself (src/lib/tracing.ts), and the
  // SDK's own traces go to OpenAI, which needs an OpenAI key.
  const runner = new Runner({ tracingDisabled: true });
  let lastAgent: string | undefined;
  try {
    const result = await runner.run(researcher, question, {
      maxTurns: MAX_STEPS,
    });
    lastAgent = result.lastAgent?.name;
  } catch (error) {
    // The turn limit ends the run as the step limit does on the other
    // frameworks: with what the notebook holds by then, and the agent it
    // ended on.
    if (!(error instanceof MaxTurnsExceededError)) throw error;
    lastAgent = error.state?._currentAgent.name;
  }
  return {
    framework: "openai",
    topic,
    report: notebook.report,
    findings: notebook.findings,
    toolCalls,
    usage: meter.usage,
    dollars: meter.dollars,
    ms: Date.now() - started,
    lastAgent,
  };
}
