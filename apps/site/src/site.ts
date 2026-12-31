// The site in one file (Day 38): who WorkBot is, the 5 questions a buyer
// asks with their answers, and the page each becomes. Every page, the
// sitemap, llms.txt and the structured data read from here, so a change to
// a question changes all of them together (pnpm check:aeo holds them to
// it). Each answer's first sentence says whose WorkBot this is, as other
// products share the name, and stands alone when lifted out of the page.

export type Question = {
  slug: string;
  question: string;
  // The answer, under 100 words, whose first sentence names the product.
  answer: string;
  // What a reader who wants more reads next, a paragraph each.
  details: string[];
  // Where a reader checks the answer, in the repository.
  sources: { label: string; path: string }[];
  // When the answer last changed, as YYYY-MM-DD.
  updated: string;
};

const REPOSITORY = "https://github.com/matheusmoreira-plank/plank-fde-training";

// The site's own address: Vercel's production address when deployed there,
// which the platform sets itself, or the local one.
const deployed = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const site = {
  name: "WorkBot",
  // The one phrase for the entity, everywhere.
  entity:
    "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course",
  description:
    "WorkBot takes in a company's requests and supplier documents, answers from its own policies, and sends each decision to the team that owns it.",
  origin: deployed ? `https://${deployed}` : "http://localhost:3001",
  repository: REPOSITORY,
  author: {
    name: "Matheus Moreira",
    url: "https://github.com/matheusmoreira-plank",
  },
  published: "2026-12-16",
  updated: "2026-12-31",
};

export const questions: Question[] = [
  {
    slug: "what-is-workbot",
    question: "What is WorkBot?",
    answer:
      "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course, takes in a company's requests and supplier documents and sends each to the team that owns it. It reads invoices, emails and letters into records, answers staff and customers from the company's own policies, and leaves every decision that commits the company to a person. It is not the other products named WorkBot.",
    details: [
      "Requests arrive on a form, by voice, from a document or through a chat, and each goes to one of the company's teams, such as operations, finance, support, people or IT. The company's teams, policies and assistant's name live in one configuration file per customer, so a second company is a second deployment.",
      "Every model call is traced with its cost, every answer is scored by an evaluation suite before a change ships, and the source is public on GitHub.",
    ],
    sources: [
      {
        label: "What WorkBot is, and what it doesn't do",
        path: "brain/product/workbot.md",
      },
      { label: "How a customer is configured", path: "docs/config.md" },
    ],
    updated: "2026-12-31",
  },
  {
    slug: "how-does-workbot-read-supplier-invoices",
    question: "How does WorkBot read supplier invoices?",
    answer:
      "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course, reads a supplier invoice from a PDF or a photo into a record with a confidence for each field, and files it as a request for the finance team. An invoice over $5,000, or a field it is unsure of, waits in an inbox for a person to check before it is filed. A file it can't read is kept, with the reason in plain words, so someone can ask the supplier again.",
    details: [
      "A PDF with a text layer is read as its text, and a scan or a photo as the image, on a small model whose accuracy is measured on 32 labeled documents. The rules that hold an invoice for review, such as the $5,000 limit, are written as rules, not prompts, so they decide the same way every time.",
      "Documents are read off a queue, a few at a time per sender, so one supplier's batch never holds up the others, and a run that gives up is kept to send back once its cause is fixed.",
    ],
    sources: [
      {
        label: "Each document format's path to the model, measured",
        path: "docs/documents.md",
      },
      { label: "A document that was never filed", path: "docs/operations.md" },
    ],
    updated: "2026-12-31",
  },
  {
    slug: "can-workbot-keep-our-data-separate",
    question: "Can WorkBot keep our company's data separate and private?",
    answer:
      "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course, keeps each company's rows apart in its database with row-level security, and a company that needs more gets a stack of its own: its own cloud project, database and encryption key. On its Kubernetes deployment, every call out goes through one proxy that allows only listed hosts and logs each request. Its security questionnaire says which of these controls run today and which are written but not yet applied in a cloud account.",
    details: [
      "Staff sign in with a key, and every page, action and tool checks the person's role in code, below the model, so a tricked model can do only what the person it acts for could do, and only after their yes.",
      "The cloud's controls, such as a key per environment rotated every 90 days and logs of every read of a secret, are written as Terraform and tested as plans; no customer's cloud account runs them yet.",
    ],
    sources: [
      { label: "The page for security reviewers", path: "docs/review.md" },
      {
        label: "The security questionnaire, with what runs today",
        path: "docs/questionnaire.md",
      },
    ],
    updated: "2026-12-31",
  },
  {
    slug: "how-much-does-workbot-cost-to-run",
    question: "How much does WorkBot cost to run?",
    answer:
      "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course, costs an estimated $175 to $294 a month to run for 1,000 users, depending on the platform, and $2,243 to $2,646 at 100,000 users, at December 2026 list prices. At that size the model is most of the bill, so every task runs on a small model unless its evaluation shows it needs a larger one. These are planning estimates, to check against each platform's prices.",
    details: [
      "The estimate assumes each monthly user has 20 chat turns and sends 2 documents, at about $0.0008 a turn and $0.0005 a document on the small model. On the large model, the same work costs about 40 times as much at list price.",
      "A monthly budget alerts at 50, 90 and 100% of the cloud's spend, and a daily alert watches the model's own spend.",
    ],
    sources: [
      { label: "The costs on each platform", path: "docs/hosting.md" },
      { label: "The budget, and who hears of it", path: "docs/operations.md" },
    ],
    updated: "2026-12-31",
  },
  {
    slug: "how-does-workbot-connect-to-our-systems",
    question: "How does WorkBot connect to the systems we already use?",
    answer:
      "WorkBot, the back-office assistant Matheus Moreira builds in public in Plank's AI FDE course, reaches a company's systems through the server each vendor keeps for AI assistants, and its first connection is GitHub issues as the ticketing system. It keeps a copy of the tickets to read, and writes only after the person says yes, once per request. It also reads a vendor's web portal that has no API, in a browser kept to that portal. For systems with no such server, the design names an integration platform, not yet built.",
    details: [
      "The model sees a few of WorkBot's own tools rather than each vendor's, so what it can do stays small and checked: find a ticket, file one, or comment on one. Each write names its request, so the same request never files twice.",
      "The web chat, SMS, WhatsApp and Slack reach the same assistant, with one conversation across them.",
    ],
    sources: [
      {
        label: "The routes to a customer's systems",
        path: "docs/integrations.md",
      },
      { label: "One assistant on every channel", path: "docs/channels.md" },
    ],
    updated: "2026-12-31",
  },
];

// The answer engines' crawlers, named one by one in robots.txt (Day 38), as some read only a rule that names them: the
// crawlers that train, the ones behind each assistant's search, and the
// fetches a user's question triggers.
export const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
];

export function questionOf(slug: string): Question | undefined {
  return questions.find((each) => each.slug === slug);
}

export function pageOf(question: Question): string {
  return `${site.origin}/questions/${question.slug}`;
}

export function sourceUrl(path: string): string {
  return `${site.repository}/blob/main/${path}`;
}
