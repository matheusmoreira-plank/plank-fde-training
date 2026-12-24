import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";
import { z } from "zod";
import { query } from "@/lib/db";
import type { Embedder } from "@/lib/embeddings";
import { policyFrontMatter } from "@/lib/policies";

// The knowledge base: Markdown documents in content/knowledge/<section>, which
// WorkBot splits into chunks, one per ## section, and indexes for 2 kinds of
// search: by words, with Postgres full text search, and by meaning, with
// embeddings, when an embedder is set. A chunk carries its document's title,
// so a search hit is a place a person could open.

export const SECTIONS = ["policies", "manuals", "it", "faq", "people"] as const;
export type Section = (typeof SECTIONS)[number];

const ROOT = path.join(process.cwd(), "content", "knowledge");
// A document's path: its section and slug, such as faq/refunds.
const DOCUMENT_PATH = /^([a-z]+)\/([a-z0-9-]+)$/;

export type KnowledgeDocument = z.infer<typeof policyFrontMatter> & {
  path: string;
  section: Section;
  slug: string;
  body: string;
};

function isSection(name: string): name is Section {
  return (SECTIONS as readonly string[]).includes(name);
}

function parseDocument(
  section: Section,
  slug: string,
  source: string,
): KnowledgeDocument {
  const { data, content } = matter(source, {
    // Front matter is YAML. gray-matter would eval a `---js` block.
    engines: {
      javascript: () => {
        throw new Error("Front matter must be YAML.");
      },
    },
  });
  const parsed = policyFrontMatter.safeParse(data);
  if (!parsed.success) {
    throw new Error(
      `content/knowledge/${section}/${slug}.md: ${z.prettifyError(parsed.error)}`,
    );
  }
  return {
    path: `${section}/${slug}`,
    section,
    slug,
    ...parsed.data,
    body: content.trim(),
  };
}

// Every document in the sections given, by path.
export async function listDocuments(
  sections: readonly Section[] = SECTIONS,
): Promise<KnowledgeDocument[]> {
  const documents = await Promise.all(
    sections.map(async (section) => {
      const files = (await readdir(path.join(ROOT, section))).filter((file) =>
        file.endsWith(".md"),
      );
      return Promise.all(
        files.map(async (file) =>
          parseDocument(
            section,
            file.slice(0, -".md".length),
            await readFile(path.join(ROOT, section, file), "utf8"),
          ),
        ),
      );
    }),
  );
  return documents.flat().sort((a, b) => a.path.localeCompare(b.path));
}

// One document by its path, such as faq/refunds, or undefined for a path
// that names none, or one outside the sections given.
export async function getDocument(
  documentPath: string,
  sections: readonly Section[] = SECTIONS,
): Promise<KnowledgeDocument | undefined> {
  const match = DOCUMENT_PATH.exec(documentPath);
  if (!match) return undefined;
  const [, section, slug] = match;
  if (!isSection(section) || !sections.includes(section)) return undefined;
  try {
    const source = await readFile(
      path.join(ROOT, section, `${slug}.md`),
      "utf8",
    );
    return parseDocument(section, slug, source);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export type Chunk = {
  path: string;
  section: Section;
  title: string;
  heading: string;
  position: number;
  // The section's text, without its heading.
  body: string;
};

// A document's chunks, one per ## section, in order.
export function chunksOf(document: KnowledgeDocument): Chunk[] {
  return document.body
    .split(/^## /m)
    .slice(1)
    .map((part, position) => {
      const newline = part.indexOf("\n");
      const heading = (newline < 0 ? part : part.slice(0, newline)).trim();
      const body = newline < 0 ? "" : part.slice(newline + 1).trim();
      return {
        path: document.path,
        section: document.section,
        title: document.title,
        heading,
        position,
        body,
      };
    });
}

function hashOf(document: KnowledgeDocument): string {
  return createHash("sha256")
    .update(`${document.title}\n${document.body}`)
    .digest("hex")
    .slice(0, 16);
}

// pgvector's text form of a vector, which Postgres casts with ::vector.
function vectorText(values: readonly number[]): string {
  return `[${values.join(",")}]`;
}

export type IndexReport = {
  documents: number;
  chunks: number;
  // The documents whose chunks were written this time.
  changed: number;
  // Whether the chunks carry embeddings, and from which model.
  embeddings?: string;
};

export type IndexOptions = {
  embedder?: Embedder;
  // Rewrite every document, even those whose text hasn't changed.
  force?: boolean;
  documents?: readonly KnowledgeDocument[];
};

// Writes every document's chunks to the chunks table, with their embeddings
// when an embedder is given. It works document by document: a document whose
// text and embeddings are already in the index is left alone, an edited one
// has its chunks replaced, and a deleted one has its chunks removed.
export async function indexKnowledge(
  options: IndexOptions = {},
): Promise<IndexReport> {
  const documents = options.documents ?? (await listDocuments());
  const indexed = z
    .array(
      z.object({
        path: z.string(),
        hash: z.string(),
        // The one model every chunk of the document was embedded with, or
        // null when they have none or differ.
        model: z.string().nullable(),
      }),
    )
    .parse(
      await query(
        `select path, min(hash) as hash,
           case when bool_and(embedding is not null)
             and count(distinct model) = 1 then min(model) end as model
         from chunks group by path`,
      ),
    );
  const current = new Map(indexed.map((entry) => [entry.path, entry]));
  const paths = documents.map((document) => document.path);
  await query(`delete from chunks where not (path = any($1::text[]))`, [paths]);

  let changed = 0;
  let chunks = 0;
  for (const document of documents) {
    const hash = hashOf(document);
    const parts = chunksOf(document);
    chunks += parts.length;
    const known = current.get(document.path);
    // A document is reused only when its text is the same and its chunks
    // were embedded by the same model, or by none when no embedder is given.
    if (
      !options.force &&
      known?.hash === hash &&
      (!options.embedder || known.model === options.embedder.model)
    ) {
      continue;
    }
    const vectors = options.embedder
      ? await options.embedder.embed(
          parts.map((part) => `${part.title}: ${part.heading}\n\n${part.body}`),
          "document",
        )
      : undefined;
    // One statement, so a document is replaced whole or not at all: its
    // chunks are written over the rows at the same positions, and the rows
    // past its last chunk are removed.
    await query(
      `with removed as (
         delete from chunks where path = $1 and position >= $2
       )
       insert into chunks
         (path, section, title, heading, position, body, hash, embedding,
          model)
       select $1, $3, $4, part.heading, part.position, part.body, $5,
         part.embedding::vector, $10
       from unnest($6::text[], $7::int[], $8::text[], $9::text[])
         as part(heading, position, body, embedding)
       on conflict (path, position) do update set
         section = excluded.section,
         title = excluded.title,
         heading = excluded.heading,
         body = excluded.body,
         hash = excluded.hash,
         embedding = excluded.embedding,
         model = excluded.model`,
      [
        document.path,
        parts.length,
        document.section,
        document.title,
        hash,
        parts.map((part) => part.heading),
        parts.map((part) => part.position),
        parts.map((part) => part.body),
        parts.map((_, index) => (vectors ? vectorText(vectors[index]) : null)),
        options.embedder?.model ?? null,
      ],
    );
    changed += 1;
  }
  return {
    documents: documents.length,
    chunks,
    changed,
    embeddings: options.embedder?.model,
  };
}

// The index is brought up to date once per process, on the first search, so
// a deploy with new or edited documents indexes them.
let indexing: Promise<IndexReport> | undefined;

export function ensureIndex(embedder?: Embedder): Promise<IndexReport> {
  if (!indexing) {
    indexing = indexKnowledge({ embedder });
    indexing.catch(() => {
      indexing = undefined;
    });
  }
  return indexing;
}

// For the tests: index again on the next search.
export function resetIndexing(): void {
  indexing = undefined;
}

export type Hit = {
  path: string;
  title: string;
  heading: string;
  score: number;
  // The start of the section's text.
  excerpt: string;
};

export type FindResult = {
  // How the hits were found: by meaning, with embeddings, or by words.
  mode: "meaning" | "words";
  hits: Hit[];
};

// Words too common to tell the chunks apart.
const STOP_WORDS = new Set(
  "a about after all also an and any are as at be by can could do does for from get has have how i if in into is it its may me more my no not of on or our should so than that the their them then there they this to up was we what when where which who why will with without would you your".split(
    " ",
  ),
);

function wordsOf(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return [
    ...new Set(
      words.filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
    ),
  ];
}

// A preview only, so the model reads the section with cat before it relies
// on it.
const EXCERPT_LENGTH = 120;

const hitRow = z.object({
  path: z.string(),
  title: z.string(),
  heading: z.string(),
  body: z.string(),
  score: z.coerce.number(),
});

function toHit(row: z.infer<typeof hitRow>): Hit {
  const flat = row.body.replace(/\s+/g, " ").trim();
  return {
    path: row.path,
    title: row.title,
    heading: row.heading,
    score: Math.round(row.score * 1000) / 1000,
    excerpt:
      flat.length > EXCERPT_LENGTH ? `${flat.slice(0, EXCERPT_LENGTH)}…` : flat,
  };
}

// The chunks that best match a question, from the sections given. With an
// embedder and an index built with embeddings, they're ranked by cosine
// similarity to the question's embedding. Otherwise by words: a chunk that
// holds any of the question's words matches, ranked by how many it holds.
export async function find(
  question: string,
  embedder: Embedder | undefined,
  sections: readonly Section[] = SECTIONS,
  limit = 10,
): Promise<FindResult> {
  await ensureIndex(embedder);

  if (embedder) {
    const [counted] = await query(
      `select count(*)::int as count from chunks
       where section = any($1::text[]) and model = $2`,
      [sections, embedder.model],
    );
    if (Number(counted?.count) > 0) {
      const [vector] = await embedder.embed([question], "query");
      const rows = await query(
        `select path, title, heading, body,
           1 - (embedding <=> $1::vector) as score
         from chunks
         where section = any($2::text[]) and model = $4
         order by embedding <=> $1::vector
         limit $3`,
        [vectorText(vector), sections, limit, embedder.model],
      );
      return {
        mode: "meaning",
        hits: rows.map((row) => toHit(hitRow.parse(row))),
      };
    }
  }

  const words = wordsOf(question);
  if (words.length === 0) return { mode: "words", hits: [] };
  const rows = await query(
    `select path, title, heading, body,
       (select count(*) from unnest($1::text[]) as word
         where search @@ plainto_tsquery('english', word))::int as score
     from chunks
     where section = any($2::text[])
       and search @@ to_tsquery('english', $3)
     order by score desc, ts_rank(search, to_tsquery('english', $3)) desc,
       path, position
     limit $4`,
    [words, sections, words.join(" | "), limit],
  );
  return { mode: "words", hits: rows.map((row) => toHit(hitRow.parse(row))) };
}

export type GrepMatch = { path: string; heading: string; line: string };

export type GrepResult = {
  matches: GrepMatch[];
  // Whether more lines matched than were returned.
  truncated: boolean;
};

const MAX_PATTERN = 100;
const MAX_MATCHES = 30;

// A quantified group that is itself quantified, such as (a+)+, can take
// forever on a long line, so such a pattern is refused.
// A group counts as repeating when a repeat sits anywhere inside it, however
// many groups deep.
function hasNestedQuantifier(pattern: string): boolean {
  // One entry per open group: whether a repeat sits inside it so far.
  const open: boolean[] = [false];
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "\\") {
      i++;
    } else if (inClass) {
      inClass = char !== "]";
    } else if (char === "[") {
      inClass = true;
    } else if (char === "(") {
      open.push(false);
    } else if (char === ")" && open.length > 1) {
      const repeats = open.pop();
      const next = pattern[i + 1];
      const quantified = next === "+" || next === "*" || next === "{";
      if (repeats && quantified) return true;
      if (repeats || quantified) open[open.length - 1] = true;
    } else if (char === "+" || char === "*" || char === "{") {
      open[open.length - 1] = true;
    }
  }
  return false;
}

// The lines that match a pattern, a case-insensitive regular expression, in
// one document or in every document of the sections given, each with its
// path and the heading it sits under.
export async function grep(
  pattern: string,
  documentPath: string | undefined,
  sections: readonly Section[] = SECTIONS,
): Promise<GrepResult> {
  if (pattern.length > MAX_PATTERN || hasNestedQuantifier(pattern)) {
    throw new Error(
      `Use a pattern of at most ${MAX_PATTERN} characters, without a repeated group inside a repeat.`,
    );
  }
  let expression: RegExp;
  try {
    expression = new RegExp(pattern, "i");
  } catch {
    throw new Error(`"${pattern}" isn't a valid regular expression.`);
  }

  let documents: KnowledgeDocument[];
  if (documentPath !== undefined) {
    const document = await getDocument(documentPath, sections);
    if (!document) {
      throw new Error(`There is no document at ${documentPath}.`);
    }
    documents = [document];
  } else {
    documents = await listDocuments(sections);
  }

  const matches: GrepMatch[] = [];
  let truncated = false;
  for (const document of documents) {
    let heading = "";
    for (const line of document.body.split("\n")) {
      if (line.startsWith("## ")) heading = line.slice(3).trim();
      if (!line.trim() || !expression.test(line)) continue;
      if (matches.length === MAX_MATCHES) {
        truncated = true;
        break;
      }
      matches.push({ path: document.path, heading, line: line.trim() });
    }
    if (truncated) break;
  }
  return { matches, truncated };
}
