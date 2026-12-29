# Integrations

How WorkBot reaches the systems the customer already runs, from Day 27. Each
system gets one route: an integration platform with a catalog of tools and
managed auth (Composio), a platform that also syncs the data (Nango), or the
vendor's own MCP server. The route decides what WorkBot owns itself: the auth,
the tool definitions or a sync.

## The customer's systems

| System                                                             | Route                                                    | What the route needs                                                       | Its result                                                              |
| ------------------------------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Ticketing: GitHub issues in `matheusmoreira-plank/workbot-tickets` | GitHub's remote MCP server, with a sync built in WorkBot | A fine-grained token with Issues: read and write, on that repository alone | Measured                                                                |
| A CRM: contacts, deals and activities                              | Composio                                                 | A Composio account, and a CRM sandbox connected per user                   | From documentation: no account was opened                               |
| Ticketing synced from Linear or a Zendesk sandbox                  | Nango                                                    | A Nango account, the provider's OAuth app and a sync                       | From documentation: no account was opened                               |
| A calendar, for appointment reminders                              | A calendar integration                                   | A calendar account                                                         | Out of scope: no account, so Day 18's reminders keep their own schedule |

Of what a platform adds beyond auth, WorkBot needs one piece today, the sync,
and builds it itself (`src/lib/tickets.ts`). GitHub's server takes a token, so
its route is the one open today.

## The flow

```mermaid
flowchart LR
  issues["GitHub issues:<br/>workbot-tickets"]
  server["GitHub's MCP server:<br/>api.githubcopilot.com/mcp/"]
  sync["sync-tickets on Inngest:<br/>every 15 minutes and on demand"]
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
