# Top-5 retrieval against the investigation agent

`pnpm compare:retrieval` (`apps/web/cli/compare-retrieval.ts`) answers 10
questions over the knowledge base twice. Both runs use claude-haiku-5-5, so
the comparison measures retrieval, not model size:

- **Top-5:** `find` returns the 5 best chunks, which are pasted whole into
  one call. The call answers from them and cites their paths.
- **Agent:** the investigation agent (`src/lib/investigate.ts`) explores with
  `find`, `ls`, `cat` and `grep`, without web search. From Day 15 the research
  analyst takes its place; see the last section.

The knowledge base has no embeddings yet (no `VOYAGE_API_KEY`), so `find`
searched by words in both runs.

An answer is correct when it states the figure or rule and cites the section
it comes from. The grades below held in each of 3 runs on 2026-12-21.

| #   | Question                                                     | Answer in the corpus                                                                                             | Top-5     | Agent   |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------- | ------- |
| 1   | Can a support agent approve a $400 refund on their own?      | Yes, up to $500 (policies/customer-refunds#Refund approval limits)                                               | Correct   | Correct |
| 2   | How long does a refund take to show up on a customer's card? | Sent within 2 business days, then 5 to 10 business days (faq/refunds)                                            | Correct   | Correct |
| 3   | By when must an invoice be approved for Friday's run?        | 12:00 Lisbon time on Thursday (manuals/paying-supplier-invoices)                                                 | Correct   | Correct |
| 4   | How many leave days carry over, and by when?                 | 5 days, by 31 March (people/annual-leave)                                                                        | Correct   | Correct |
| 5   | When does the wellbeing allowance start, how much, how long? | $50 a month after probation (people/benefits); probation is 90 days, 180 for management (people/your-first-week) | **Wrong** | Correct |
| 6   | Loan laptop when working from home, and replacement cycle    | Couriered within 2 business days; replaced every 4 years (it/replacing-or-returning-a-laptop)                    | Correct   | Correct |
| 7   | Enterprise annual price, and its uptime commitment           | $40 per user per month (faq/plans-and-pricing); 99.95% (faq/service-status-and-outages)                          | **Wrong** | Correct |
| 8   | SEV1 report cadence, and the postmortem draft's day          | Every 15 minutes (manuals/running-an-incident-call); Day 3 (manuals/writing-a-postmortem)                        | Correct   | Correct |
| 9   | Remote worker allowances for a desk, a chair and internet    | $500 one-off; $40 a month (policies/remote-work)                                                                 | Correct   | Correct |
| 10  | How long backups and support tickets are kept                | 35 days; 3 years (policies/data-retention)                                                                       | Correct   | Correct |

Top-5 got 8 of 10, and the agent got 10.

## The 2 that top-5 got wrong

Both need a second document that the question's own words don't rank.

- **5, wellbeing allowance:** top-5 had people/benefits, which says the
  allowance starts after probation and points to people/your-first-week. It
  retrieved the wrong section of that document (payroll details and the
  laptop), so it said it couldn't tell how long the wait is. The agent
  followed the pointer, grepped for probation and read
  people/your-first-week#Pass your probation period.
- **7, Enterprise uptime:** top-5's 5 chunks were all about plans and
  pricing, so it gave the price and said its sections had no uptime figure.
  The agent ran a second `find` for the uptime and read
  faq/service-status-and-outages#What uptime do you commit to on each plan?.

Each time, top-5 said what its sections were missing instead of guessing a
figure.

## Cost

| Run   | Tokens, run 1 | Tokens, run 2 | Tokens, run 3 |
| ----- | ------------- | ------------- | ------------- |
| Top-5 | 12,613        | 12,855        | 12,700        |
| Agent | 178,599       | 184,506       | 175,898       |

The agent used about 14 times the tokens: about 16,000 a question, against
about 1,300, since every step resends the conversation. At Haiku's prices
each run cost about 2 cents, nearly all of it the agent's. The agent spent 4
to 7 steps a question, with up to 38,000 tokens on question 6 in run 2, where
it grepped and read a third section it didn't need.

Top-5 is enough when one section answers the question, which was the case for
8 of the 10. The agent earns its tokens when the answer spans documents or one
document points to another.

## The research analyst, from Day 15

On Day 15 the research analyst replaced the investigation agent in
`src/lib/investigate.ts`. The analyst hands the question to its knowledge
specialist, which explores with the same 4 tools, then writes the report.
`pnpm compare:retrieval` runs it on the knowledge base alone, both agents on
claude-haiku-5-5, and ends each row with what both answers cost. One run on
2026-12-22:

- The analyst got all 10. Top-5 got the same 8, and was wrong again on 5 and 7.
- Top-5 used 12,672 tokens, for $0.0023 in all. The analyst used 307,757
  tokens, for $0.0403: 24 times the tokens, against 14 for the agent alone,
  since 2 loops each resend their own conversation.
- Question 9 cost the most, $0.0104 and 81,749 tokens. The analyst asked the
  knowledge base twice, and its report points out that the remote-work
  policy's $500 for a desk and chair conflicts with the expense policy's
  limit of $300 a year for home office equipment, and names both owners.
  Top-5's 5 sections didn't include the expense policy.
