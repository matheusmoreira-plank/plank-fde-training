# Growth: answer engines, a target list and outreach

Day 38. How WorkBot finds its customers. D29 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md)
records the decision. This page says what was measured after the first
run, what wasn't and why, and what the next iteration changes.

## The site, built for answer engines

- **One file, `apps/site/src/site.ts`,** holds the 5 questions a buyer
  asks, with their answers. Every page is made from it:
  - a prerendered page per question, the answer first;
  - `robots.txt`, which lets every crawler in, and names the answer
    engines' 11 one by one;
  - a sitemap dated by each answer, never by the build;
  - `llms.txt`, the whole site as plain text;
  - schema.org graphs: the product and its author, and for each question
    an article, its FAQ entry and its breadcrumbs.
- **Each answer opens with one phrase for the entity:** "WorkBot, the
  back-office assistant Matheus Moreira builds in public in Plank's AI
  FDE course". Other products are named WorkBot, and the baseline's
  answers said so before saying anything else.
- **Every page carries its author and its date.**
- **`pnpm check:aeo` is the checklist as 9 tests.** `pnpm check` runs it,
  so a regression fails CI:
  - every crawler allowed, by name;
  - the sitemap complete and honestly dated;
  - `llms.txt` holding every answer;
  - each answer under 100 words, opening with the entity;
  - each page's answer in its first 100 words, in the HTML, with no
    JavaScript, with its author and date and its structured data;
  - the home page linking every question with a real anchor.

## Citations

`pnpm aeo`, and the `aeo-watch` job every Monday at 09:00 UTC, ask each
assistant each question with its web search on, twice: as they name
WorkBot, and as a buyer asks with no name
(`content/growth/questions.json`). Each answer's sources are kept in the
`citations` table, and `/admin/growth` shows them.

- **What is counted:** whether WorkBot's site or its repository is among
  an answer's sources. For Claude's web search, the sources are every page
  it retrieved, which can be more than the answer cites, so this counts
  pages retrieved, the looser of the two.
- **Who is asked:** Claude alone, on Haiku 5.5, as it is the one
  assistant with a key. Another joins as one more entry in the list.
- **The baseline, on 2026-12-31:** WorkBot cited in **0 of 10** answers.

| Question                                 | As named, the first sentence                                                                           | With no name, who answered                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| What is WorkBot?                         | "'WorkBot' is a name used by several unrelated products, so the answer depends on which one you mean." | Other assistants' sites, papers and lists |
| How does WorkBot read supplier invoices? | "I couldn't find any documentation for a product called 'WorkBot' that reads supplier invoices"        | Invoice-automation vendors                |
| Can WorkBot keep our data separate?      | "I can't confirm from public sources that WorkBot keeps your company's data separate and private."     | Cloud providers' docs and papers          |
| How much does WorkBot cost to run?       | "The answer depends on which WorkBot you mean."                                                        | Pricing pages and comparison sites        |
| How does WorkBot connect to our systems? | "There are several products called WorkBot, and they connect to other systems in different ways."      | Integration vendors                       |

- **The most cited hosts instead:** workhub.ai, en.wikipedia.org,
  github.com (other repositories), blog.flowsystem.ai, arxiv.org and
  docsbot.ai.
- **Why 0:** the site has no public address yet, so no crawler has read
  it. The repository is public, but no answer reached it.
- **The cost:** $0.026 of tokens on Haiku, and the web searches, billed
  apart at about $10 per 1,000, about 30 cents in all.

## The target list

- **The ideal customer, as criteria in code** (`src/lib/accounts.ts`):
  an independent or regional building-supply dealer in the United
  States, of about 20 to 500 employees. Such a back office handles heavy
  supplier paperwork, contractors' credit and delivery requests: the work
  WorkBot does. An account must meet both of these to rank.
- **The score, out of 10:**
  - 2 points each for 2 or more locations, trade credit for
    contractors, invoices or statements online, and a current
    back-office opening;
  - 1 point each for job-site delivery and a buying group.
- **Every fact carries its page and a quote from it.** An unknown fact
  scores nothing, so a score recomputes from its evidence, and the tests
  hold the list to that.
- **Company data only:** no person's name, email or profile is in the
  list.
- **How it was built:** 5 research agents, one per region, read each
  company's own pages and the pages about it, such as its buying group's
  news. They rejected the chains' banners and the acquired dealers they
  found, with their reasons. The code computes the scores.
- **The pilot, in `content/growth/accounts.json`:** 25 accounts, in 25
  states.
  - **15 qualify:** an employee count within the range, on a page read.
    The other 10 have no count any researcher could read, or a count
    over 500: HPM's 550, and Koopman's "over 500", kept as 501, the
    least it means.
  - **12 of the 15 are kept,** and 1, Western Building Center (MT),
    scores 10 of 10.
  - **3 are held back:** Mitchell Lumber and Builders Supply, as no
    acquisition search was run, and Wilson Lumber, as manufacturing is a
    large part of its business.
- **The review:** Claude read every row's evidence and notes, standing
  in for a person, and marked each so (`by: "stand-in"`).
  - **The spot-check:** 4 quotes, checked on their live pages, were all
    there. A review by Codex then found Koopman qualified on "over 500"
    employees stored as 500, which the list now keeps as 501.
  - **What a person still does:** check each quote on its page before
    outreach. The agents' fetches pass a page through a model, so a
    quote may differ from the page in its words.
- **Toward 200:** the next pass repeats the regional search with the
  same criteria, and starts with the 9 accounts whose employee count no
  one could read.

| Rank | Account                                 | State | Score |
| ---- | --------------------------------------- | ----- | ----- |
| 1    | Western Building Center                 | MT    | 10    |
| 2    | Bloedorns                               | WY    | 9     |
| 3    | Kirchner Building Centers               | IL    | 8     |
| 3    | McCray Lumber & Millwork                | KS    | 8     |
| 3    | Zuern Building Products & Design Center | WI    | 8     |
| 6    | Cardinal Home Center                    | VA    | 7     |
| 6    | Kuiken Brothers                         | NJ    | 7     |
| 6    | The Building Center                     | NC    | 7     |
| 6    | Viking Lumber                           | ME    | 7     |
| 6    | Woodson Lumber                          | TX    | 7     |
| 11   | Tague Lumber                            | PA    | 6     |
| 12   | Huskey Building Supply                  | TN    | 5     |

## Outreach within the rules

- **The sequence** (`src/lib/outreach.ts`): 3 emails to a company's
  general address, on days 0, 4 and 10, which owes nothing after a reply
  or an unsubscribe.
- **What every message carries:**
  - its sender and a postal address, as CAN-SPAM requires;
  - a signed one-click unsubscribe, in its headers (RFC 8058) and its
    body.

  None can be made without all 3.

- **The opt-out:**
  - `/api/unsubscribe` takes the POST and refuses a forged token.
  - Its GET only shows a button, as a mail scanner's look must
    unsubscribe no one.
  - The address goes into `suppressions`, which every send checks
    first.
- **The one personal line:** a fact the research found, with the page it
  came from, so a message says only what is true.
- **LinkedIn and Instagram:** drafts from the same evidence, for a person
  to send. Automating either platform's personal accounts breaks its
  terms, so nothing does.
- **Consent:**
  - The first email goes to a company's published general address, as a
    business to a business.
  - In the EU, that first email needs a legitimate interest under the
    GDPR, and the pilot list is US companies only.
  - No person's name or address is in the list.

**Nothing was sent.** Before the first message:

- **A sending domain:** its SPF record names the provider, and its DKIM
  key signs each message.
- **A DMARC policy:** Google's sender guidelines ask every sender for SPF
  or DKIM, and a bulk sender to Gmail for all 3.
- **A real sender and postal address,** the unsubscribe secret, and the
  app at a public https:// address for the one-click link:
  `OUTREACH_SENDER`, `OUTREACH_POSTAL_ADDRESS`, `UNSUBSCRIBE_SECRET` and
  `APP_URL`. Without any of the 4, no message is made.
- **A provider to send through,** whose bounces and complaints add to
  `suppressions`: not built yet.

## What was measured, and what wasn't

| Measure              | After the first run                           | Why                                                               |
| -------------------- | --------------------------------------------- | ----------------------------------------------------------------- |
| Citations            | 0 of 10, on one assistant                     | The site has no public address; 2 more assistants need their keys |
| The AEO checklist    | 9 of 9 checks pass, in CI                     |                                                                   |
| The target list      | 25 accounts in 25 states: 15 qualify, 12 kept |                                                                   |
| Replies and meetings | Not measured: nothing sent                    | The sending domain's records and a real sender come first         |

## The next iteration

1. **Deploy the site** at its own address, set `SITE_URL`, and submit its
   sitemap to the search engines. The hypothesis: once crawled, the
   branded questions cite it within 4 weekly runs, as each answer now
   says whose WorkBot it is in its first sentence.
2. **Add the second and third assistants,** such as ChatGPT's and
   Perplexity's search, each one more entry in the assistants' list,
   once their keys are set.
3. **Grow the list to 200 accounts,** from the same criteria, with a
   person checking each row's evidence before it is kept.
4. **Set up the sending domain** (SPF, DKIM, DMARC) and a provider, then
   send the sequence to the reviewed accounts' published addresses, and
   count replies and meetings on `/admin/growth`.
