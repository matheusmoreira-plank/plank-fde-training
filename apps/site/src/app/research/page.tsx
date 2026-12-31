import type { Metadata } from "next";
import { jsonLd } from "@/structured-data";
import {
  type Confidence,
  confidenceOf,
  dossier,
  findingConfidence,
  sourceOf,
  weakestFinding,
} from "@/research";
import { site } from "@/site";

// The research dossier (Day 39), from src/research.json: the question,
// what was found with each finding's confidence, the weakest named as
// such, how it was done, and every claim with its sources. The dataset is
// at /research/dossier.json.

export const metadata: Metadata = {
  title: `Research: ${dossier.question} | ${site.name}`,
  description: dossier.summary,
  alternates: { canonical: `${site.origin}/research` },
};

const LABEL: Record<Confidence, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
};

function Label({ confidence }: { confidence: Confidence }) {
  return (
    <span className="rounded-full border border-foreground/20 px-2 py-0.5 text-xs font-medium">
      {LABEL[confidence]}
    </span>
  );
}

export default function ResearchPage() {
  const weakest = weakestFinding();
  const graph = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: dossier.question,
    description: dossier.summary,
    url: `${site.origin}/research`,
    license: "https://creativecommons.org/licenses/by/4.0/",
    creator: {
      "@type": "Person",
      name: site.author.name,
      url: site.author.url,
    },
    datePublished: dossier.published,
    dateModified: dossier.updated,
    distribution: {
      "@type": "DataDownload",
      encodingFormat: "application/json",
      contentUrl: `${site.origin}/research/dossier.json`,
    },
  };
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-6 py-20 font-sans sm:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(graph) }}
      />
      <header className="flex flex-col gap-4">
        <p className="text-sm font-semibold uppercase tracking-widest text-foreground/60">
          Research
        </p>
        <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
          {dossier.question}
        </h1>
        <p className="text-lg leading-8">{dossier.summary}</p>
        <p className="text-sm text-foreground/60">
          By {site.author.name}, with research agents. Updated{" "}
          <time dateTime={dossier.updated}>{dossier.updated}</time>.{" "}
          {dossier.claims.length} claims from {dossier.sources.length} sources.
          The dataset is at{" "}
          <a
            href="/research/dossier.json"
            className="underline underline-offset-4"
          >
            /research/dossier.json
          </a>
          , under {dossier.license}.
        </p>
      </header>

      <section aria-labelledby="findings" className="flex flex-col gap-6">
        <h2 id="findings" className="text-2xl font-semibold tracking-tight">
          What we found
        </h2>
        {dossier.findings.map((finding) => (
          <article key={finding.id} className="flex flex-col gap-2">
            <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
              {finding.title} <Label confidence={findingConfidence(finding)} />
              {finding.id === weakest?.id && (
                <span className="text-xs font-medium text-foreground/60">
                  The weakest finding
                </span>
              )}
            </h3>
            <p className="leading-7 text-foreground/80">{finding.text}</p>
            <p className="text-sm text-foreground/60">
              From claims{" "}
              {finding.claims.map((id, index) => (
                <span key={id}>
                  {index > 0 && ", "}
                  <a href={`#${id}`} className="underline underline-offset-4">
                    {id}
                  </a>
                </span>
              ))}
              .
            </p>
          </article>
        ))}
        {weakest && (
          <p className="leading-7">
            <strong>
              The weakest finding is &ldquo;{weakest.title}&rdquo;
            </strong>
            , as its claims rest on the fewest and least independent sources:
            read it as a lead, not a figure.
          </p>
        )}
      </section>

      <section aria-labelledby="method" className="flex flex-col gap-2">
        <h2 id="method" className="text-2xl font-semibold tracking-tight">
          How it was done
        </h2>
        <ul className="list-disc pl-6 leading-7">
          {dossier.method.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="claims" className="flex flex-col gap-6">
        <h2 id="claims" className="text-2xl font-semibold tracking-tight">
          Every claim, with its sources
        </h2>
        <ol className="flex flex-col gap-6">
          {dossier.claims.map((claim) => (
            <li key={claim.id} id={claim.id} className="flex flex-col gap-2">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                <span className="font-mono text-xs text-foreground/60">
                  {claim.id}
                </span>
                <Label confidence={confidenceOf(claim)} />
                {claim.agreement === "disagrees" && (
                  <span className="text-xs text-foreground/60">
                    Sources disagree
                  </span>
                )}
              </p>
              <p className="leading-7">{claim.claim}</p>
              <ul className="flex flex-col gap-1 pl-4 text-sm text-foreground/70">
                {claim.support.map((each) => {
                  const source = sourceOf(each.source);
                  return (
                    <li key={each.source}>
                      &ldquo;{each.quote}&rdquo;{" "}
                      {source ? (
                        <a
                          href={source.url}
                          className="underline underline-offset-4"
                        >
                          {source.publisher}
                          {source.published ? `, ${source.published}` : ""}
                        </a>
                      ) : (
                        each.source
                      )}
                      {source?.kind === "vendor" && " (a vendor)"}
                      {source?.via === "search-excerpt" &&
                        " (from a search excerpt: the page blocked automated reading)"}
                    </li>
                  );
                })}
              </ul>
              {claim.note && (
                <p className="text-sm text-foreground/60">{claim.note}</p>
              )}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
