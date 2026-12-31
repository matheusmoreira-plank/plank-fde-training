import Link from "next/link";
import { homeGraph, jsonLd } from "@/structured-data";
import { questions, site } from "@/site";

const capabilities = [
  {
    title: "Requests, from intake to done",
    description:
      "Teams send a request once, and WorkBot tracks it from the moment it arrives until it is resolved.",
  },
  {
    title: "Supplier documents, read and checked",
    description:
      "Invoices, emails and letters become records, and anything unsure waits for a person before it is filed.",
  },
  {
    title: "Answers from the company's own policies",
    description:
      "Staff and customers get answers from the company's documents, and every decision goes to the team that owns it.",
  },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-16 px-6 py-20 font-sans sm:px-10 sm:py-28">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd(homeGraph()) }}
      />
      <section className="flex flex-col gap-6">
        <p className="text-sm font-semibold uppercase tracking-widest text-foreground/60">
          {site.name}
        </p>
        <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
          The assistant for the teams that keep a company running.
        </h1>
        <p className="max-w-2xl text-lg leading-8 text-foreground/70">
          {site.entity}. {site.description}
        </p>
      </section>
      <section aria-labelledby="capabilities">
        <h2 id="capabilities" className="sr-only">
          What WorkBot does
        </h2>
        <ul className="grid gap-6 md:grid-cols-3">
          {capabilities.map((capability) => (
            <li
              key={capability.title}
              className="flex flex-col gap-2 rounded-2xl border border-foreground/10 p-6"
            >
              <h3 className="text-lg font-semibold">{capability.title}</h3>
              <p className="leading-7 text-foreground/70">
                {capability.description}
              </p>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="questions" className="flex flex-col gap-6">
        <h2 id="questions" className="text-2xl font-semibold tracking-tight">
          What buyers ask
        </h2>
        <ul className="flex flex-col gap-6">
          {questions.map((question) => (
            <li key={question.slug} className="flex flex-col gap-2">
              <h3 className="text-lg font-semibold">
                <Link
                  href={`/questions/${question.slug}`}
                  className="underline-offset-4 hover:underline"
                >
                  {question.question}
                </Link>
              </h3>
              <p className="leading-7 text-foreground/70">{question.answer}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
