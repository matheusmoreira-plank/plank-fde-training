import { dossier } from "@/research";
import { pageOf, questions, site, sourceUrl } from "@/site";

// The site as plain text for language models (Day 38), from src/site.ts,
// in the llms.txt proposal's shape: a title, a summary, then each page
// with its whole answer, so a model reads the site without parsing it.
export function llmsText(): string {
  const pages = questions.map((question) =>
    [
      `## ${question.question}`,
      "",
      question.answer,
      "",
      ...question.details.flatMap((paragraph) => [paragraph, ""]),
      `- Page: ${pageOf(question)}`,
      ...question.sources.map(
        (source) => `- ${source.label}: ${sourceUrl(source.path)}`,
      ),
      `- Updated: ${question.updated}`,
    ].join("\n"),
  );
  return [
    `# ${site.name}`,
    "",
    `> ${site.entity}. ${site.description}`,
    "",
    `By ${site.author.name} (${site.author.url}). Updated ${site.updated}. Source: ${site.repository}`,
    "",
    ...pages.flatMap((page) => [page, ""]),
    `## Research: ${dossier.question}`,
    "",
    dossier.summary,
    "",
    `- Page: ${site.origin}/research`,
    `- Dataset: ${site.origin}/research/dossier.json (${dossier.license})`,
    "",
  ].join("\n");
}
