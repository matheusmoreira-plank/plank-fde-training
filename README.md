# plank-fde-training

Your project for Plank's [AI FDE Course](https://joinplank.com/ai-fde-course).

One repository for the whole course. Day 1 scaffolds it, and every day after
adds to it: WorkBot, an enterprise workflow platform, grows here week by week.
There are no per-day folders. The project is the deliverable.

## For a customer's teams

Each role that receives WorkBot starts here. Day 37's usability sessions
found that every role started at this README and found nothing for
itself (`docs/findings.md`).

| You are               | Start with                                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| The platform engineer | [From an empty project, in order](docs/infrastructure.md#from-an-empty-project-in-order), then `docs/release-checklist.md`    |
| The operations lead   | [`docs/operations.md`](docs/operations.md): the admin pages, and what to do when a document is never filed                    |
| The security reviewer | [`docs/review.md`](docs/review.md), the one page, then `docs/questionnaire.md`, which says what runs and what is only written |
| The on-call engineer  | [`docs/operations.md`](docs/operations.md#on-call), then the runbooks in `docs/isolation.md`                                  |
| The finance manager   | [`docs/hosting.md`](docs/hosting.md#what-it-costs) for the costs, and the budget in `docs/operations.md`                      |

## How verification works

When you finish a day, open the day's page in the course and press
**Verify Day N**. Plank reads this public repository (it never writes to it)
and checks whether the commits since your last verified day are broadly that
day's work. What the day ships is the yardstick, and partial progress counts.
Days verify in order.

Keep commits small and messages honest. They are what the check reads.

## Structure

Yours to decide. From Week 6 the course moves WorkBot into a config-first
monorepo, so a layout with room for several apps and shared packages saves a
move later.

## Deploy

WorkBot runs on 3 hosted services, each set up once:

- **Vercel** hosts the web app, from the `apps/web` folder, with `pnpm` and
  the Next.js preset. A push to a pull request deploys a preview, and a merge
  to `main` deploys production.
- **Inngest Cloud** runs the durable workflows in `apps/web/src/inngest`.
  Install Inngest's Vercel integration on the project: it sets
  `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` for production and preview,
  and syncs the functions from `/api/inngest` on each deploy, a preview into
  a branch environment of its own. Previews sit behind Vercel's Deployment
  Protection, so create a Protection Bypass for Automation secret in the
  project's settings and paste it into the integration's settings in Inngest,
  or a preview's sync fails and its inbox can't start a run.
- **Postgres with pgvector**, such as Neon, holds the data. The app runs its
  schema when it first connects, so a new database needs no step of its own.

WorkBot's employee pages need a sign-in from Day 30. Make the first admin
from a terminal that holds the database, with `pnpm users add "<name>"
--role admin`, which prints a key once, then sign in at `/sign-in` and add
the others on `/admin/users`. Set `SECRETS_KEY`, 32 random bytes in base64
(`openssl rand -base64 32`), on Vercel, so people can connect their own
integration tokens; [`docs/security.md`](docs/security.md) is the note for
a customer's security review.

A deployment serves one customer: the file `CUSTOMER` names in
`apps/web/content/customers/`, `fieldstone-supply` by default. It is read at
build, so a second tenant, such as `harbor-dental`, is a second Vercel
project with its own `CUSTOMER` and its own database.
[`docs/config.md`](docs/config.md) brings up a tenant, adds a rule and adds an
entity.

The customer's ticketing system is optional: GitHub issues in one repository,
through GitHub's remote MCP server. Make a fine-grained token on that
repository alone, and set it as `GITHUB_TOKEN` with `GITHUB_REPO` as
owner/name in 2 places:

- **On Vercel,** for production and preview, a token with Issues: read only,
  marked Sensitive: nothing deployed writes to GitHub. There the sync copies
  the issues every 15 minutes, and `/admin/tickets` shows the copy, with
  Sync now.
- **In `apps/web/.env.local`,** for the machine, a token with Issues: read
  and write. The terminal chat gets the ticket tools there, which file and
  comment, and `pnpm github:probe` checks these local settings, not
  Vercel's.

Without both settings, nothing syncs, the webhook changes nothing, and the chat
has no ticket tools.
`/admin/tickets` still shows the copy pulled before, as removing the settings
deletes nothing. [`docs/integrations.md`](docs/integrations.md) says why
this route, against Composio and Nango.

The copy is kept fresh 3 ways: the pull every 15 minutes, GitHub's webhook
as each issue changes, and a reconciliation every night at 04:00 UTC, which
reads every issue and fixes what the other 2 missed (Reconcile now does it at
once). The webhook is optional too. To turn it on, add one to the repository
on GitHub (Settings, Webhooks):

- the payload URL `https://<production's address>/api/webhooks/github`;
- the content type `application/json`;
- a secret of your own;
- the Issues event alone.

Then set the same secret as `GITHUB_WEBHOOK_SECRET` on Vercel, for production.
Previews sit behind Deployment Protection, so deliveries reach production
alone. On the machine, the `gh webhook forward` extension
(`gh extension install cli/gh-webhook`) forwards the repository's deliveries
to the local server. Without the secret, the webhook answers 503 and takes
none, and the pull and the reconciliation still keep the copy.

Give each environment its own keys and its own database:

| Environment | Where it runs                 | Its keys and database                                               |
| ----------- | ----------------------------- | ------------------------------------------------------------------- |
| Development | `pnpm dev` and `pnpm inngest` | `apps/web/.env.local`, and a local Postgres or the embedded one     |
| Staging     | Vercel's preview deployments  | Vercel's Preview variables, and Inngest's branch environments       |
| Production  | The `main` branch on Vercel   | Vercel's Production variables, and Inngest's production environment |

`apps/web/.env.example` lists every variable, with what needs it. Secrets stay
on the server: only variables named `NEXT_PUBLIC_*` reach the browser, and
WorkBot has none. This project's previews still share production's database;
to make staging its own, give Vercel's Preview environment a `DATABASE_URL`
of its own, such as a Neon branch, and an `APP_URL`, staging's address, so a
request's link in a ticket search opens there.

Before a release, run `/pre-deploy`, the Claude Code skill in
`.claude/skills/pre-deploy`: it runs the type check and the tests, looks for
a stray `console.log`, and checks that the variables the example file marks
as required are set. After the deploy, check `/api/health`, which reports
the commit and whether the database answers, and Inngest's dashboard, which
lists the functions synced from it.

## Your profile

Every verified day appears on your public profile at
`joinplank.com/fde/<your-github-login>`, with what you shipped and the skills
it added. The repository description links to it; add the same link as the
repository's website so it shows under the name.
