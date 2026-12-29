# Integrations

How WorkBot reaches the systems the customer already runs, from Day 27. Each
system gets one route: an integration platform with a catalog of tools and
managed auth (Composio), a platform that also syncs the data (Nango), or the
vendor's own MCP server. The route decides what WorkBot owns itself: the auth,
the tool definitions or a sync.

## The customer's systems

| System                                                             | Route                                                    | What the route needs                                                                                                                  | Its result                                                              |
| ------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Ticketing: GitHub issues in `matheusmoreira-plank/workbot-tickets` | GitHub's remote MCP server, with a sync built in WorkBot | A fine-grained token on that repository alone: Issues read and write where the chat runs, read only on a deployment, which only syncs | Measured                                                                |
| A CRM: contacts, deals and activities                              | Composio                                                 | A Composio account, and a CRM sandbox connected per user                                                                              | From documentation: no account was opened                               |
| Ticketing synced from Linear or a Zendesk sandbox                  | Nango                                                    | A Nango account, the provider's OAuth app and a sync                                                                                  | From documentation: no account was opened                               |
| A calendar, for appointment reminders                              | A calendar integration                                   | A calendar account                                                                                                                    | Out of scope: no account, so Day 18's reminders keep their own schedule |

Of what a platform adds beyond auth, WorkBot needs one piece today, the sync,
and builds it itself (`src/lib/tickets.ts`). GitHub's server takes a token, so
its route is the one open today.

## The flow

```mermaid
flowchart LR
  issues["GitHub issues:<br/>workbot-tickets"]
  server["GitHub's MCP server:<br/>api.githubcopilot.com/mcp/"]
  sync["sync-tickets on Inngest, every 15 minutes;<br/>Sync now, in the page's Server Action"]
  copy[("tickets in Postgres:<br/>the copy")]
  tools["find_ticket, file_ticket,<br/>comment_on_ticket"]
  chat["The employee chat:<br/>pnpm chat"]
  issues --- server
  server -- "list_issues, read-only" --> sync
  sync -- "upserts each issue" --> copy
  chat --> tools
  tools -- "find_ticket reads" --> copy
  tools -- "a write, once per key" --> server
```

The sync reads through a connection that can't write. The 2 write tools are
the only arrows into the ticketing system, and each makes its write once per
idempotency key.

## What was built

The measured route, in code lines without comments or blank lines:

| Part                                                                 | Lines | What it does                                                                                                                             |
| -------------------------------------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| The MCP client (`src/lib/mcp.ts`, `src/lib/github.ts`)               | 285   | Connects over Streamable HTTP with a bearer token, lists the tools, calls one, and closes. A call and a start are cut off after a minute |
| The sync (`src/lib/tickets.ts`, `src/inngest/sync-tickets.ts`)       | 496   | Pulls the changed issues into `tickets`, one pull of a repository at a time, every 15 minutes and on demand, and searches the copy       |
| The tools and once (`src/lib/ticket-tools.ts`, `src/lib/tickets.ts`) | 646   | The 3 tools below, each write once per key, with a lost answer found in GitHub rather than written again                                 |
| The page (`/admin/tickets`)                                          | 207   | The copy, its last pull, and Sync now                                                                                                    |

Their tests are 115, in the client's, the sync's and the tools' files, on an
in-memory MCP server and a fake GitHub that answers as the server answers
WorkBot's connection. A live test files, repeats, comments, finds both writes
again as if their answers were lost, and closes its issue.

## The tools

The model sees 3 tools in place of the server's 11 issue tools
(`src/lib/ticket-tools.ts`, in `employeeTools`, so the terminal chat gets
them when a repository is configured):

| Tool                | Reads or writes                         | Input                              | What it does                                                                                                                                                                        |
| ------------------- | --------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `find_ticket`       | Reads the copy, no call to GitHub       | `words`                            | The configured repository's issues and WorkBot's requests whose title or body holds every word, up to 10, with when the issues were last pulled, and whether they are still filling |
| `file_ticket`       | Writes through the server, once per key | `title`, `body`, `key`, `dry_run`  | Files an issue whose body ends with "Filed by WorkBot (KEY).", after the person sees the text and says yes                                                                          |
| `comment_on_ticket` | Writes through the server, once per key | `number`, `text`, `key`, `dry_run` | Comments on an issue, refusing a pull request's number or a moved issue, with the comment ending "Posted by WorkBot (KEY).", after the person says yes                              |

No tool closes, reassigns or deletes a ticket. A dry run describes the write
and makes none.

## The 3 routes compared

Each entry says where it comes from: **measured** on WorkBot's own run (29
Dec), **from documentation**, read on the vendor's pages the same day, or
**unknown** when neither says. Composio and Nango need an account, and none
was opened, so their columns are documentation.

| Question                         | GitHub's MCP server                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Composio                                                                                                                                                                                                                            | Nango                                                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Time to a first working call     | **Measured:** a fine-grained token with Issues: read and write on one repository, 2 settings, then `pnpm github:probe`: connecting and listing the tools took 2.2, 2.3 and 3.6 s over 3 runs, a page of 100 issues 1.1 to 1.3 s. The first try failed with "Could not resolve to a Repository", as the token had been made without that repository; the token's page fixed it                                                                                                                                             | **From documentation:** an account and its API key, a user ID of your own, and a connection through a hosted Connect Link, before the first catalog tool runs. **Unknown:** how long that takes                                     | **From documentation:** an account, an integration with a Nango-managed OAuth app (GitHub, Linear, Zendesk and HubSpot have one), and a connection through the hosted Connect UI. **Unknown:** how long that takes                   |
| Auth per user                    | **Measured:** none. One token makes every call, so every filing is the token's account's, as the issues WorkBot filed show. **From documentation:** the remote server also takes OAuth, which the host app sets up; WorkBot would pass the SDK's `OAuthClientProvider`, which it doesn't build                                                                                                                                                                                                                            | **From documentation:** a connected account per user ID, made through the Connect Link; Composio keeps the credentials and refreshes OAuth tokens before they expire                                                                | **From documentation:** a connection per user or organization, tagged with your ID, through the Connect UI, on Nango's OAuth app or your own; Nango keeps and refreshes the credentials                                              |
| Schema control                   | **Measured:** WorkBot writes the tools the model sees, 3 around the server's 11. The answers stay the vendor's: on WorkBot's connection `issue_read` returns the issue itself and a bare list of comments, where the server Claude Code's sessions reach wraps them, so the adapter reads both; empty labels and a zero comment count are left out                                                                                                                                                                        | **From documentation:** catalog tools have fixed schemas, named `{TOOLKIT}_{ACTION}`; schema modifiers change what the agent sees, but not over MCP; your own tools are experimental, calling the API through `proxyExecute`        | **From documentation:** a catalog tool's source can be copied into your project and edited (`nango pull --catalog`), your own tools take Zod schemas, and unified models are optional and written by you, one mapping per provider   |
| What breaks when a token expires | **Measured:** a bad token is refused at the connection, in 0.2 s, with "unauthorized: token authentication failed", before any tool runs. The sync then fails without retrying, the copy stays as it was and `/admin/tickets` shows its age, `find_ticket` keeps answering from it, and a write fails as unreached and gives its key back. **From documentation:** a fine-grained token expires on its date, 30 days by default and up to 366, or never unless a policy forbids it, and is revoked then, beyond restoring | **From documentation:** a connection whose refresh token is revoked or expired turns `EXPIRED`, a `composio.connected_account.expired` webhook says so, a tool call fails with "Auth refresh required", and the user connects again | **From documentation:** Nango refreshes before expiry and at least daily; a failed refresh sends an auth webhook with `success: false`, it retries for several days, then the connection answers 424 `invalid_credentials`           |
| Coverage                         | **Measured:** one system, the issues toolset's 11 tools. **From documentation:** the server's default toolsets also cover repositories, pull requests, users and the account's context                                                                                                                                                                                                                                                                                                                                    | **From documentation:** 1,500 or 2,000 apps, as 2 of its pages say, and 20,000 tools; GitHub 1,332 tools and 46 triggers, Linear 48 and 12, Zendesk 484 and 2, HubSpot 356 and 2                                                    | **From documentation:** 1,866 APIs in its catalog and 27,000 tools; GitHub 53 tools and 8 syncs, Linear 46 and 9, Zendesk 27 and 12, HubSpot 49 and 9                                                                                |
| A sync                           | **Measured:** none from the vendor, so WorkBot built it: 496 lines, and 14 review rounds to make overlapping, capped and restarted pulls safe                                                                                                                                                                                                                                                                                                                                                                             | **From documentation:** none: tools, proxied calls and triggers, polled every 2 minutes by default or pushed by the app                                                                                                             | **From documentation:** syncs write records to Nango's cache, a webhook says when they change, and the app reads the changes by cursor; polling as often as every 30 seconds                                                         |
| Cost                             | **Measured:** no bill. The cost is WorkBot's own code, 1,634 lines, and its review: 17, 14 and 35 rounds over the 3 pull requests. **From documentation:** GitHub's REST limit is 5,000 requests an hour per user, with secondary limits; the MCP server's documentation states none of its own                                                                                                                                                                                                                           | **From documentation:** Hobby is free, with 100,000 tool calls a month, 20,000 of them on Composio's managed apps; Pro is $29 a month with $29 of credit, then $0.0003 a call, on a page marked upcoming                            | **From documentation:** Free, with 10 connections and 10,000 tool calls a month, as hard caps; pay as you go is $50 a month with $50 of credit, $0.29 a connection a month and $0.001 a tool call; the Growth add-on is $450 a month |
| Self-hosting                     | **Measured:** nothing to host; WorkBot calls GitHub's remote server                                                                                                                                                                                                                                                                                                                                                                                                                                                       | **From documentation:** in your own cloud on the Enterprise plan, run by Composio; a Helm install only through sales                                                                                                                | **From documentation:** Enterprise only, in your own cloud run by Nango, or self-managed with Helm                                                                                                                                   |

## The choice

The vendor's own MCP server where there is one, and a platform for the long
tail. GitHub's server took a token and a probe to reach, and left WorkBot
the tool surface, the copy and the once-per-key rule, which the product needs
to own: what the model sees, and what it may write. A platform pays where the
customer has many systems WorkBot only reads, or each user must connect their
own account: Composio for breadth of actions, Nango again when the data must
be synced and the team would rather not own the sync. The sync took 496
lines and 14 review rounds here, the part Nango's sync would replace.

## Out of scope

- **A CRM through Composio:** it needs a Composio account and a CRM sandbox,
  and neither was opened, so its column is documentation.
- **Ticketing through Nango:** the same, with a Nango account; WorkBot's own
  sync stands where Nango's would.
- **The calendar reminders:** no calendar account, so Day 18's reminders keep
  their own schedule.
- **A person's own authorization:** every write is the token's account's.
  OAuth per person would pass the SDK's `OAuthClientProvider` in place of the
  token, which WorkBot doesn't build.

## Reproduce the measured column

1. Make a fine-grained token on GitHub with Issues: read and write, on one
   repository alone, for the machine; a deployment, which only reads, takes
   one with Issues: read only.
2. Set `GITHUB_TOKEN` and `GITHUB_REPO` (owner/name) in `apps/web/.env.local`.
3. Run `pnpm github:probe`: it connects, lists the tools, reads a page of
   100 issues and tries a bad token, each timed.
4. From `apps/web`, with that repository kept for tests, run
   `GITHUB_LIVE_WRITES=owner/name pnpm exec vitest run --config vitest.live.config.mts src/lib/ticket-tools.live.test.ts`,
   which files, comments, finds and closes an issue through the tools.
