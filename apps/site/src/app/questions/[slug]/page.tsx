import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { jsonLd, questionGraph } from "@/structured-data";
import { pageOf, questionOf, questions, site, sourceUrl } from "@/site";

// A page per question a buyer asks (Day 38), prerendered from src/site.ts:
// the question as the title, the answer first, then the details and where
// to check them.

export function generateStaticParams() {
  return questions.map((question) => ({ slug: question.slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/questions/[slug]">): Promise<Metadata> {
  const question = questionOf((await params).slug);
  if (!question) return {};
  return {
    title: `${question.question} | ${site.name}`,
    description: question.answer,
    alternates: { canonical: pageOf(question) },
  };
}

export default async function QuestionPage({
  params,
}: PageProps<"/questions/[slug]">) {
  const question = questionOf((await params).slug);
  if (!question) notFound();
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-20 font-sans sm:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(questionGraph(question)) }}
      />
      <nav aria-label="Breadcrumb" className="text-sm text-foreground/60">
        <Link href="/" className="underline-offset-4 hover:underline">
          {site.name}
        </Link>{" "}
        / {question.question}
      </nav>
      <article className="flex flex-col gap-6">
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          {question.question}
        </h1>
        <p className="text-lg leading-8">{question.answer}</p>
        {question.details.map((paragraph) => (
          <p key={paragraph} className="leading-7 text-foreground/80">
            {paragraph}
          </p>
        ))}
        <section aria-labelledby="sources" className="flex flex-col gap-2">
          <h2 id="sources" className="text-lg font-semibold">
            Where to check this
          </h2>
          <ul className="list-disc pl-6 leading-7">
            {question.sources.map((source) => (
              <li key={source.path}>
                <a
                  href={sourceUrl(source.path)}
                  className="underline underline-offset-4"
                >
                  {source.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
        <p className="text-sm text-foreground/60">
          By {site.author.name}. Updated{" "}
          <time dateTime={question.updated}>{question.updated}</time>.
        </p>
      </article>
    </main>
  );
}
