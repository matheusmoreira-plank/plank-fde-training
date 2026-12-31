import { pageOf, type Question, questions, site } from "@/site";

// The site's structured data, as schema.org JSON-LD graphs (Day 38): the
// home page names the product, its author and the 5 questions; each
// question page is an article with its FAQ entry and its breadcrumbs.

const author = {
  "@type": "Person",
  "@id": `${site.origin}/#author`,
  name: site.author.name,
  url: site.author.url,
};

const product = {
  "@type": "SoftwareApplication",
  "@id": `${site.origin}/#product`,
  name: site.name,
  description: site.entity,
  applicationCategory: "BusinessApplication",
  author: { "@id": author["@id"] },
  url: site.origin,
  sameAs: [site.repository],
};

function faqEntry(question: Question) {
  return {
    "@type": "Question",
    name: question.question,
    acceptedAnswer: { "@type": "Answer", text: question.answer },
  };
}

export function homeGraph() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      author,
      product,
      {
        "@type": "WebSite",
        "@id": `${site.origin}/#website`,
        name: site.name,
        url: site.origin,
        description: site.description,
        author: { "@id": author["@id"] },
      },
      {
        "@type": "FAQPage",
        "@id": `${site.origin}/#faq`,
        mainEntity: questions.map(faqEntry),
      },
    ],
  };
}

export function questionGraph(question: Question) {
  const url = pageOf(question);
  return {
    "@context": "https://schema.org",
    "@graph": [
      author,
      product,
      {
        "@type": "Article",
        "@id": `${url}#article`,
        headline: question.question,
        description: question.answer,
        url,
        author: { "@id": author["@id"] },
        about: { "@id": product["@id"] },
        datePublished: site.published,
        dateModified: question.updated,
      },
      {
        "@type": "FAQPage",
        "@id": `${url}#faq`,
        mainEntity: [faqEntry(question)],
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: site.name,
            item: site.origin,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: question.question,
            item: url,
          },
        ],
      },
    ],
  };
}

// A graph as the text of a script tag: "<" escaped, so no value can close
// the tag early.
export function jsonLd(graph: object): string {
  return JSON.stringify(graph).replace(/</g, "\\u003c");
}
