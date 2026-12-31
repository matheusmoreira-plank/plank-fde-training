import { z } from "zod";

// The target list's accounts and their scores, as code (Day 38). An
// account is a company, never a person: each fact it holds comes with the
// page it was read from and a quote from that page, and a fact with no
// evidence is unknown, which scores nothing. The ideal customer is an
// independent or regional building-supply dealer in the United States, of
// about 20 to 500 employees, whose back office handles supplier paperwork
// and contractors' accounts: an account must meet both to be ranked, and
// the rest of its score comes from the criteria below. The list lives in
// content/growth/accounts.json, built by an agent and checked by a
// person; the scores are always recomputed here, never stored.

export const evidence = z.object({
  url: z.url(),
  // A short quote from the page that shows the fact.
  quote: z.string().min(1).max(300),
});

const fact = <T extends z.ZodType>(value: T) =>
  z.object({ value, evidence }).nullable();

export const account = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string().min(1),
  website: z.url(),
  state: z.string().regex(/^[A-Z]{2}$/),
  facts: z.object({
    independentDealer: fact(z.boolean()),
    employees: fact(z.number().int().positive()),
    locations: fact(z.number().int().positive()),
    contractorCredit: fact(z.boolean()),
    onlineAccounts: fact(z.boolean()),
    hiringBackOffice: fact(z.boolean()),
    delivery: fact(z.boolean()),
    buyingGroup: fact(z.string().min(1)),
  }),
  notes: z.string(),
  // What the review decided, why, and who reviewed: a person, or a model
  // standing in for one, never passed off as a person's.
  review: z
    .object({
      kept: z.boolean(),
      reason: z.string(),
      by: z.enum(["person", "stand-in"]),
    })
    .optional(),
});
export type Account = z.infer<typeof account>;
export type Facts = Account["facts"];

type Criterion = {
  id: string;
  label: string;
  points: number;
  // Whether the account meets it, from its facts; an unknown fact is false.
  met(facts: Facts): boolean;
};

// The 2 an account must meet to be ranked at all.
export const REQUIRED: Criterion[] = [
  {
    id: "independent-dealer",
    label: "An independent or regional building-supply dealer in the US",
    points: 0,
    met: (facts) => facts.independentDealer?.value === true,
  },
  {
    id: "size",
    label: "About 20 to 500 employees",
    points: 0,
    met: (facts) =>
      facts.employees !== null &&
      facts.employees.value >= 20 &&
      facts.employees.value <= 500,
  },
];

// The rest of the score, out of 10: what makes the back office's paperwork
// heavy, and WorkBot's work worth more.
export const CRITERIA: Criterion[] = [
  {
    id: "locations",
    label: "2 or more locations, so requests cross yards and teams",
    points: 2,
    met: (facts) => (facts.locations?.value ?? 0) >= 2,
  },
  {
    id: "contractor-credit",
    label:
      "Trade credit for contractors, so credit applications and statements",
    points: 2,
    met: (facts) => facts.contractorCredit?.value === true,
  },
  {
    id: "online-accounts",
    label: "Invoices or statements online, so the paperwork is already digital",
    points: 2,
    met: (facts) => facts.onlineAccounts?.value === true,
  },
  {
    id: "hiring-back-office",
    label: "Hiring now for accounts payable, credit, purchasing or the office",
    points: 2,
    met: (facts) => facts.hiringBackOffice?.value === true,
  },
  {
    id: "delivery",
    label: "Delivers to job sites, so dispatch requests",
    points: 1,
    met: (facts) => facts.delivery?.value === true,
  },
  {
    id: "buying-group",
    label:
      "In a buying group, so its suppliers' invoices come in a known shape",
    points: 1,
    met: (facts) => facts.buyingGroup !== null,
  },
];

export const MAX_SCORE = CRITERIA.reduce((sum, each) => sum + each.points, 0);

export type Scored = {
  account: Account;
  // Whether it meets both required criteria.
  qualifies: boolean;
  score: number;
  met: string[];
};

export function score(account: Account): Scored {
  const qualifies = REQUIRED.every((criterion) => criterion.met(account.facts));
  const met = CRITERIA.filter((criterion) => criterion.met(account.facts));
  return {
    account,
    qualifies,
    score: qualifies ? met.reduce((sum, each) => sum + each.points, 0) : 0,
    met: met.map((criterion) => criterion.id),
  };
}

// The list ranked: the qualifying accounts a review kept, the highest
// score first, then by name; the rest after, to see why.
export function rank(accounts: readonly Account[]): Scored[] {
  return accounts
    .map(score)
    .sort(
      (a, b) =>
        Number(b.qualifies && b.account.review?.kept !== false) -
          Number(a.qualifies && a.account.review?.kept !== false) ||
        b.score - a.score ||
        a.account.name.localeCompare(b.account.name),
    );
}
