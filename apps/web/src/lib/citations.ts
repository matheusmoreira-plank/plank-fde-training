import { anthropic } from "@ai-sdk/anthropic";
import { generateText, type LanguageModel, type ToolSet } from "ai";
import { z } from "zod";
import questionsFile from "../../content/growth/questions.json";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { aiModel, modelOf, routesFor } from "@/lib/routing";
import { TENANTS } from "@/lib/trace-model";
import { withTrace } from "@/lib/tracing";

// Whether the answer engines cite WorkBot (Day 38): each assistant is
// asked each of the 5 buyer questions with its web search on, twice, as it
// names WorkBot and as a buyer asks it with no name, and the sources it
// returns are kept in the citations table. WorkBot is cited when a source
// is the public site (SITE_URL) or the repository. For Claude's web search,
// the sources are every page it retrieved, which can be more than the
// answer cites: that is what is counted, and docs/growth.md says so.

export const buyerQuestion = z.object({
  slug: z.string(),
  branded: z.string(),
  unbranded: z.string(),
});
export const BUYER_QUESTIONS = z.array(buyerQuestion).parse(questionsFile);
export type BuyerQuestion = z.infer<typeof buyerQuestion>;

export const FORMS = ["branded", "unbranded"] as const;
export type Form = (typeof FORMS)[number];

const REPOSITORY = "github.com/matheusmoreira-plank/plank-fde-training";

export type Source = { url: string; title?: string };
export type Asked = { model: string; text: string; sources: Source[] };

// An assistant, by name, and how it is asked a question with its search on.
// Another assistant joins as one more entry, once its key is set.
export type Assistant = {
  name: string;
  ask(question: string): Promise<Asked>;
};

// The research task's first Anthropic route: the measurement asks Claude,
// with Anthropic's own search tool, so a route override that names another
// provider for research never answers under Claude's name.
function anthropicResearchModel(): LanguageModel {
  const route = routesFor("research")
    .map(modelOf)
    .find((each) => each.provider === "anthropic");
  if (!route) {
    throw new Error(
      "The research task has no Anthropic route, so Claude can't be asked.",
    );
  }
  return aiModel(route.provider, route.id);
}

// Claude, on the research task's first Anthropic route alone, with Anthropic's web
// search tool, which runs on Anthropic's side: a fallback to another
// provider would drop the tool, so there is none.
export function claude(model?: LanguageModel): Assistant {
  return {
    name: "claude",
    async ask(question) {
      const used = model ?? anthropicResearchModel();
      const tools: ToolSet = {
        web_search: anthropic.tools.webSearch_20250305({ maxUses: 3 }),
      };
      const result = await generateText({
        model: used,
        tools,
        prompt: question,
      });
      return {
        model: typeof used === "string" ? used : used.modelId,
        text: result.text,
        sources: result.sources.flatMap((source) =>
          source.sourceType === "url"
            ? [{ url: source.url, title: source.title }]
            : [],
        ),
      };
    },
  };
}

// Whether a source is WorkBot's own: the site, when it has an address,
// or the repository.
export function isOurs(url: string, siteUrl = config.siteUrl): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const site = siteUrl ? new URL(siteUrl).host : undefined;
  // The repository itself or a page under it, never another whose name
  // starts the same.
  const path = `${parsed.host}${parsed.pathname}`.replace(/\/+$/, "");
  return (
    (site !== undefined && parsed.host === site) ||
    path === REPOSITORY ||
    path.startsWith(`${REPOSITORY}/`)
  );
}

export const citationRow = z.object({
  id: z.uuid(),
  run: z.string(),
  assistant: z.string(),
  model: z.string(),
  slug: z.string(),
  form: z.enum(FORMS),
  question: z.string(),
  ours: z.boolean(),
  sources: z.array(z.object({ url: z.string(), title: z.string().optional() })),
  opening: z.string(),
  error: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type CitationRow = z.infer<typeof citationRow>;

const COLUMNS = `id, run, assistant, model, slug, form, question, ours, sources,
  opening, error,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    as "createdAt"`;

// The answer's first sentence, which says whose WorkBot it describes.
function openingOf(text: string): string {
  return (text.trim().split(/(?<=[.!?])\s/)[0] ?? "").slice(0, 300);
}

// One question, in one form, to one assistant, kept as a row; a failure is
// kept too, with its error, so a run's count says what was asked.
export async function askAndKeep(
  run: string,
  assistant: Assistant,
  question: BuyerQuestion,
  form: Form,
): Promise<CitationRow> {
  // A retried step finds its row and asks nothing again.
  const [kept] = await query(
    `select ${COLUMNS} from citations
     where run = $1 and assistant = $2 and slug = $3 and form = $4`,
    [run, assistant.name, question.slug, form],
  );
  if (kept) return citationRow.parse(kept);
  const text = question[form];
  let asked: Asked | undefined;
  let error: string | null = null;
  try {
    asked = await withTrace(
      {
        tenant: TENANTS.growth,
        name: `aeo/${assistant.name}/${question.slug}`,
      },
      () => assistant.ask(text),
    );
  } catch (cause) {
    error = (cause instanceof Error ? cause.message : String(cause)).slice(
      0,
      500,
    );
  }
  const sources = asked?.sources ?? [];
  const [row] = await query(
    `insert into citations (run, assistant, model, slug, form, question, ours,
       sources, opening, error)
     values ($1, $2, $3, $4, $5, $6, $7, $8::text::jsonb, $9, $10)
     on conflict (run, assistant, slug, form) do update set run = excluded.run
     returning ${COLUMNS}`,
    [
      run,
      assistant.name,
      asked?.model ?? "",
      question.slug,
      form,
      text,
      sources.some((source) => isOurs(source.url)),
      JSON.stringify(sources),
      openingOf(asked?.text ?? ""),
      error,
    ],
  );
  return citationRow.parse(row);
}

export async function citationsOf(run: string): Promise<CitationRow[]> {
  const rows = await query(
    `select ${COLUMNS} from citations where run = $1 order by created_at, id`,
    [run],
  );
  return rows.map((row) => citationRow.parse(row));
}

// Each run's count: the questions asked, how many cited WorkBot, and how
// many failed, newest first.
export async function citationRuns(
  limit = 12,
): Promise<
  { run: string; at: string; asked: number; cited: number; failed: number }[]
> {
  const rows = await query(
    `select run,
       to_char(min(created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at,
       count(*)::int as asked,
       count(*) filter (where ours)::int as cited,
       count(*) filter (where error is not null)::int as failed
     from citations group by run order by min(created_at) desc limit $1`,
    [limit],
  );
  return z
    .array(
      z.object({
        run: z.string(),
        at: z.string(),
        asked: z.number(),
        cited: z.number(),
        failed: z.number(),
      }),
    )
    .parse(rows);
}
