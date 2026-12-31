import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import Home from "@/app/page";
import QuestionPage, {
  generateMetadata,
  generateStaticParams,
} from "@/app/questions/[slug]/page";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { SiteFooter } from "@/footer";
import { llmsText } from "@/llms";
import { AI_CRAWLERS, pageOf, questions, site } from "@/site";

// The AEO checklist as tests (pnpm check:aeo, Day 38), which pnpm check
// runs, so a regression fails the build: an assistant can retrieve each
// page, read it without JavaScript, and cite it.

const today = new Date().toISOString().slice(0, 10);

function textOf(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function graphsOf(html: string): { "@type": string; [key: string]: unknown }[] {
  const scripts = [
    ...html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    ),
  ];
  return scripts.flatMap(([, json]) => JSON.parse(json)["@graph"]);
}

async function render(slug: string): Promise<string> {
  return renderToStaticMarkup(
    await QuestionPage({
      params: Promise.resolve({ slug }),
      searchParams: Promise.resolve({}),
    }),
  );
}

describe("retrievable", () => {
  test("robots.txt lets every answer engine's crawler read the whole site, by name, and names the sitemap", () => {
    const { rules, sitemap: map } = robots();
    const list = Array.isArray(rules) ? rules : [rules];
    for (const crawler of AI_CRAWLERS) {
      const rule = list.find((each) =>
        [each.userAgent].flat().includes(crawler),
      );
      expect(rule?.allow, crawler).toBe("/");
      expect(rule?.disallow, crawler).toBeUndefined();
    }
    expect(map).toBe(`${site.origin}/sitemap.xml`);
  });

  test("the sitemap has the home page and every question's, each dated by its answer, never later than today", () => {
    const entries = sitemap();
    expect(entries.map((entry) => entry.url)).toEqual([
      site.origin,
      ...questions.map(pageOf),
      `${site.origin}/research`,
    ]);
    for (const question of questions) {
      const entry = entries.find((each) => each.url === pageOf(question));
      expect(entry?.lastModified).toBe(question.updated);
    }
    for (const entry of entries) {
      expect(String(entry.lastModified)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(String(entry.lastModified) <= today).toBe(true);
    }
  });

  test("llms.txt holds the whole site as plain text: the entity, and every question with its answer and page", () => {
    const text = llmsText();
    expect(text.startsWith(`# ${site.name}\n`)).toBe(true);
    expect(text).toContain(site.entity);
    for (const question of questions) {
      expect(text).toContain(`## ${question.question}`);
      expect(text).toContain(question.answer);
      expect(text).toContain(pageOf(question));
    }
  });

  test("every question has a prerendered page, with its canonical address", async () => {
    expect(generateStaticParams()).toEqual(
      questions.map((question) => ({ slug: question.slug })),
    );
    for (const question of questions) {
      const metadata = await generateMetadata({
        params: Promise.resolve({ slug: question.slug }),
      } as never);
      expect(metadata.alternates?.canonical).toBe(pageOf(question));
    }
  });
});

describe("readable and citable", () => {
  test("each answer stands alone: under 100 words, opening with the one phrase for the entity", () => {
    for (const question of questions) {
      expect(question.answer.split(/\s+/).length, question.slug).toBeLessThan(
        100,
      );
      expect(question.answer.startsWith(site.entity), question.slug).toBe(true);
      expect(question.question.endsWith("?"), question.slug).toBe(true);
    }
  });

  test("each question page carries its answer in its first 100 words, in the HTML, with its author and date", async () => {
    for (const question of questions) {
      const html = await render(question.slug);
      const words = textOf(html).split(" ");
      const opening = words.slice(0, 100).join(" ");
      expect(html).toContain(`<h1`);
      expect(opening, question.slug).toContain(question.question);
      expect(opening, question.slug).toContain(question.answer.split(". ")[0]);
      expect(textOf(html)).toContain(`By ${site.author.name}`);
      expect(html).toContain(`dateTime="${question.updated}"`);
    }
  });

  test("each question page's structured data is its article, its FAQ entry and its breadcrumbs", async () => {
    for (const question of questions) {
      const graph = graphsOf(await render(question.slug));
      const types = graph.map((node) => node["@type"]);
      expect(types).toEqual(
        expect.arrayContaining([
          "Person",
          "SoftwareApplication",
          "Article",
          "FAQPage",
          "BreadcrumbList",
        ]),
      );
      const article = graph.find((node) => node["@type"] === "Article");
      expect(article).toMatchObject({
        headline: question.question,
        dateModified: question.updated,
        datePublished: site.published,
      });
      const faq = graph.find((node) => node["@type"] === "FAQPage");
      expect(faq?.mainEntity).toEqual([
        {
          "@type": "Question",
          name: question.question,
          acceptedAnswer: { "@type": "Answer", text: question.answer },
        },
      ]);
    }
  });

  test("the home page links every question with a real anchor, and its data names the product, its author and the 5 questions", () => {
    const html = renderToStaticMarkup(<Home />);
    for (const question of questions) {
      expect(html).toContain(`href="/questions/${question.slug}"`);
    }
    expect(textOf(html)).toContain(site.entity);
    const graph = graphsOf(html);
    const faq = graph.find((node) => node["@type"] === "FAQPage");
    expect((faq?.mainEntity as unknown[]).length).toBe(questions.length);
    expect(
      graph.find((node) => node["@type"] === "SoftwareApplication"),
    ).toMatchObject({
      name: site.name,
      description: site.entity,
    });
  });

  test("every page's footer names the author and the date", () => {
    const text = textOf(renderToStaticMarkup(<SiteFooter />));
    expect(text).toContain(`By ${site.author.name}`);
    expect(text).toContain(`Updated ${site.updated}`);
  });
});
