import { buildUserPrompt, isNonEmptySpec, type Spec } from "@json-render/core";
import {
  createTextStreamResponse,
  streamText,
  toTextStream,
  type LanguageModel,
} from "ai";
import { catalog } from "@/lib/catalog";
import { customer, teamList } from "@/lib/customer";
import { ModelSetupError, modelFor } from "@/lib/routing";
import { requestSummary, type RequestSummary } from "@/lib/requests";

// Generated pages: the model builds a page from the catalog's components and
// streams it as JSON patches, one per line, which useUIStream applies in the
// browser. It runs on the web chat's model, through the same AI SDK adapter.

const SYSTEM = `You are WorkBot's page builder. You build pages for the people who run a company's internal requests, from the components below and the company's live request data.`;

// WorkBot's rules, after the catalog's own. The last one overrides the
// catalog's advice to fill state with sample data.
export const PAGE_RULES = [
  "Use the numbers in REQUEST DATA as they are and never invent figures. Every count, title, team, priority, status and date on the page comes from REQUEST DATA. Where it can't answer the request, say so in a Text or an Alert instead of making something up.",
  `Write teams, priorities and statuses as people read them: ${teamList(customer)}; Low, Normal, High and Urgent; Open, In progress and Done. Write dates as the day, such as Dec 21, 2026, never as the ISO string.`,
  'A form that files a request has a title Input, a details Textarea, a team Select and a priority Select, bound under /form, and a Button whose press runs submit_request with each field as { "$state": "/form/<field>" }.',
  "Seed state only with values from REQUEST DATA, a tab's first value or empty form fields. Never add sample data.",
  "Send every prop each component lists, with null where there is nothing to say. A prop marked ? in AVAILABLE COMPONENTS takes null; it is never left out.",
];

// The instructions hold what stays the same across an edit: the catalog and
// the numbers. The page on screen goes in the prompt, with the request.
export function pageInstructions(summary: RequestSummary): string {
  return [
    catalog.prompt({ system: SYSTEM, customRules: PAGE_RULES }),
    `REQUEST DATA (live from WorkBot's database, as JSON):\n${JSON.stringify(summary)}`,
  ].join("\n\n");
}

// A fresh page, or an edit when a page is on screen. The browser sends an
// empty spec, with no root, for a fresh page.
export function pagePrompt(prompt: string, currentSpec?: Spec | null): string {
  return buildUserPrompt({
    prompt,
    currentSpec:
      currentSpec && isNonEmptySpec(currentSpec) ? currentSpec : null,
  });
}

// A large dashboard is a few thousand tokens of patches.
const MAX_OUTPUT_TOKENS = 16_000;

export type PageRequest = {
  prompt: string;
  currentSpec?: Spec | null;
};

export type PageOptions = {
  model?: LanguageModel;
  abortSignal?: AbortSignal;
};

export type PageResult =
  { ok: true; response: Response } | { ok: false; status: 503; error: string };

// Streams a page as plain text, the format useUIStream reads. A text stream
// carries no error events, so a failure mid-stream is logged here and the
// browser sees the stream end, with no root if nothing came first.
export async function streamPage(
  request: PageRequest,
  options: PageOptions = {},
): Promise<PageResult> {
  let model: LanguageModel;
  try {
    model = options.model ?? modelFor("generate");
  } catch (error) {
    if (error instanceof ModelSetupError) {
      return { ok: false, status: 503, error: error.message };
    }
    throw error;
  }

  const result = streamText({
    model,
    instructions: pageInstructions(await requestSummary()),
    prompt: pagePrompt(request.prompt, request.currentSpec),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // Nothing is stored at OpenAI, as with the chat: the instructions hold
    // the company's requests.
    providerOptions: { openai: { store: false } },
    abortSignal: options.abortSignal,
    onError: ({ error }) => {
      console.error("Page generation failed:", error);
    },
  });

  return {
    ok: true,
    response: createTextStreamResponse({
      stream: toTextStream({ stream: result.stream }),
    }),
  };
}
