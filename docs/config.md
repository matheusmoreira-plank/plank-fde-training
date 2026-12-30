# Configuration first

From Day 29, what varies by customer is configuration, and the code interprets it. This guide covers bringing up a tenant, adding a rule and adding an entity, then the check's task graph and what the monorepo move waits for. The decision is D20 in [`brain/architecture/decisions.md`](../brain/architecture/decisions.md).

## The split

- **Schemas** say what exists: the customer's (`src/lib/customer.ts`), the settings' (`src/lib/settings.ts`), a rule's (`src/lib/rules.ts`) and an entity's (`src/lib/entity-model.ts`).
- **Configuration** says what this deployment does: `content/defaults.json`, the customer's file in `content/customers/`, the rule files, and `content/entities/`.
- **Code** says how configuration is read. A file that grows conditionals is code in the wrong place; a name or a route written in code is configuration in the wrong place.

## Levels, one precedence

`resolve(defaults, overrides, env)` in `src/lib/settings.ts` is the one place the levels meet:

1. **The product's defaults,** `content/defaults.json`: each task's routes, and how long `read_url` keeps a page (`pageCacheMinutes`).
2. **The tenant's overrides,** `settings` in `content/customers/<id>.json`. A value replaces the default's, field by field.
3. **The environment:** a route from `ROUTES` goes first among the models its task tries.
4. **A user's preferences:** not built, as WorkBot has no users yet.

Each level is parsed when a server starts (`src/instrumentation.ts`), so a wrong file or variable fails the start, naming the field or the pair.

`CUSTOMER` names the deployment's file, `fieldstone-supply` by default. `next.config.ts` inlines it at build, so the browser and the server read the same customer, and a tenant is a build: a page prerendered at build carries the build's customer.

### Bring up a tenant

1. Write `content/customers/<id>.json` in the shape `src/lib/customer.ts` parses: the company, the assistant's name, the teams and what each owns, where each kind of document is filed, the examples, and the knowledge sections customers may read. Add `settings` for what it overrides.
2. Write `content/customers/<id>.rules` with its own rules, which may name its teams (below). The product's rules in `content/rules.rules` name no team, so they fit every tenant.
3. Run `pnpm generate`, which adds the files to the index the app reads (`src/lib/generated/customers.ts`).
4. Run `CUSTOMER=<id> pnpm build && CUSTOMER=<id> pnpm start`.

Harbor Dental (`harbor-dental.json`) is the second tenant. It has 4 teams, an assistant named Molar, the chat on the large model and a page cache of 30 minutes. Its build on 30 Dec served "Chat | Molar" and its own teams on `/requests/new`, with no change to code.

## The rule language

The rules of Day 28 were a JSON tree. They are now text, which reads in a diff and which a model can write in one line:

```
rule route-finance on ticket "A ticket without a team whose title names money goes to finance."
  when team missing and title matches "\\b(invoices?|payments?|refunds?)\\b"
  then set team "finance"
```

The grammar, in EBNF:

```
file      = { rule } ;
rule      = "rule" id "on" target string
            "when" condition { "and" condition }
            "then" action { "and" action } ;
condition = name "matches" string
          | name "missing"
          | name "over" number
          | name "in" string ;
action    = "set" name string
          | "normalize" name
          | name "from" name [ "except" string { "," string } ]
          | "flag" name "for" name string ;
target    = "ticket" | "contact" | "invoice" ;
id        = lower { lower | digit | "-" } ;        (* not a keyword *)
name      = letter { letter | digit } ;            (* not a keyword *)
string    = '"' { char } '"' ;
number    = digit { digit } [ "." digit { digit } ] ;
comment   = "#" { any - newline } ;
```

The keywords are `rule`, `on`, `when`, `then`, `and`, `matches`, `missing`, `over`, `in`, `set`, `normalize`, `from`, `except`, `flag`, `for`, `ticket`, `contact` and `invoice`. In a string, `\"` and `\\` are a quote and a backslash, and any other escape keeps its backslash. The printer escapes both, so a printed table parses back as the same table.

`src/lib/rule-language.ts` holds the same grammar in Ohm, the semantics that build the Day 28 rule objects, `parseRuleText`, which fails with the line and the column, and `printRules`. The Day 28 schema still checks the parsed rules, so ids stay unique and teams real. `pnpm generate` embeds the rule files as text (`src/lib/generated/rules.ts`), so no file is read at run time. Its 21 tests are in `src/lib/rule-language.test.ts`.

### Add a rule

- **By hand:** add it to `content/customers/<id>.rules`, then run `pnpm generate` and `pnpm test`. A typo fails at startup with its line and column.
- **Through the model:** run `pnpm rule "<what the rule should do>"`. The model gets the grammar, each kind's fields, the teams and the rules so far, and answers with one line. A line that doesn't parse, repeats an id or names a team the customer lacks goes back once with the error. Then the rule runs alone on up to 100 stored records of its kind, and the run lists what it would change. With `--approve`, it asks at the terminal, then appends the line to the customer's file and regenerates.

On 30 Dec, `pnpm rule "Tickets about the VPN, Wi-Fi or a badge reader go to IT"` gave `route-it` on its first try. On the 12 tickets copied from `workbot-tickets`, it would route #3 (VPN drops) and #5 (badge reader) to IT and change nothing else. Matheus approved it, and it is the last line of `fieldstone-supply.rules`.

## Entities from descriptions

A description in `content/entities/<name>.json` gives a name, a plural, a label, who works on it (`employee` or `customer`) and its fields. Each field has a type (`text`, `number`, `boolean` or `choice`), and can be required or have a max, multiline, options or a default. `src/lib/entity-model.ts` refuses what the generator can't write: no required field, a name used twice, or a default outside its options.

`pnpm generate` writes 6 files per entity, each starting with "Written by pnpm generate": the module with its Zod schemas and queries, the API route with its contract and its test, and the page with its form and its action. It also writes 2 indexes:

- the table statements (`src/lib/generated/tables.ts`), which import nothing and which `src/lib/schema.ts` runs last;
- the employee pages, for the admin's navigation.

An employee entity lives under `/admin` and `/api/admin`, a customer's at the root. The generator refuses to write over a hand-written file, as an entity named `requests` would, and 2 descriptions that ask for one file. A field added to a description also adds its column to a table made before it, one that may be empty, since the form and the API check it is given. `pnpm generate --check` fails when a file differs from its description or has none, as after a hand edit, and it runs first in `pnpm check`.

| Description                | Lines | Generated                                |
| -------------------------- | ----- | ---------------------------------------- |
| `vendor.json` (5 fields)   | 30    | 301 lines in 6 files, `/admin/vendors`   |
| `location.json` (6 fields) | 38    | 311 lines in 6 files, `/admin/locations` |

A new field on a generated entity is one line in its description. The Day 26 audit counted 10 files for a field on a request, which is hand-written.

### Add an entity

1. Write `content/entities/<name>.json`.
2. Run `pnpm generate`, then `pnpm test`: its generated test creates one from the required fields and refuses one without the first.
3. Edit the description, never the generated files.

## The check as a task graph

`pnpm check` runs `turbo run generate:check lint format:check typecheck test build` over `turbo.json`. That is 9 tasks: the 6 root ones over the app and `scripts/`, and the site's lint, typecheck and build. A task whose inputs didn't change is restored from the cache, and the test and build hashes include `CUSTOMER` and `DATABASE_URL`. The builds wait for their typechecks, which write into the same `.next`. In CI, `.turbo` is cached by commit and restored from the run before.

On this machine on 30 Dec:

| Run                                                    | Time   |
| ------------------------------------------------------ | ------ |
| The old sequential chain                               | 55.8 s |
| Cold, every task forced, Next.js's compiler cache warm | 49.0 s |
| Warm, nothing changed: 9 of 9 restored                 | 0.13 s |

The test suite alone takes about 42 s, so the cold run gains little in parallel. The warm run is where the graph pays.

## What the monorepo move waits for

The curriculum draws `apps/web`, `apps/api` and `apps/workers`, with packages for schemas, config, agent and integrations. WorkBot keeps one deployable (Day 26). A package with one reader is a layer, not a boundary.

The trigger is a second app, or a second reader of a package. When one arrives:

1. move the shared module into `packages/<name>` with its own `package.json` and `AGENTS.md`;
2. point both readers at it through the workspace;
3. add its tasks to `turbo.json`.

Until then, `apps/web/src/lib` stays the one place.

## What is not built

- **A user's preferences,** the fourth level: WorkBot has no users yet.
- **One knowledge base per tenant:** `content/knowledge/` is the first customer's. A tenant without a policy's owning team shows the team's id.
- **Serving several tenants from one build:** each tenant is its own build.
- **Access control on the generated `/admin` pages and `/api/admin` routes:** Day 30 adds the check.
- **Dates and relations between entities** in the generator: its types are text, number, boolean and choice.
- **A field removed or retyped** in a description leaves its old column, as the schema only adds.
- **The dry run's preview of a rule** reads a ticket's title, body, state, team and link, and an invoice's record without its review, so a rule on another field previews wrongly.
- **The tests run as the first customer,** whatever `CUSTOMER` the shell has (`vitest.config.mts`).
