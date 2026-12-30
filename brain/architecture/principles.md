# Architecture principles

The principles WorkBot's designs are held to from Day 26, for Weeks 7 and 8.
They are for a small team whose agents write most of the code: such a team is
limited by how much structure it can hold in its head and change quickly, and
every layer, service and schema is one more place a change has to go. So each
part has to pay for itself, and its cost is counted, not argued from taste.

Each principle has a test a reviewer can run on a design or a pull request.
Where WorkBot stands against them is the audit in
[`docs/architecture.md`](../../docs/architecture.md), and the decision behind
them is [D18](decisions.md#d18-what-varies-is-configuration-and-one-agent-until-an-eval-says-otherwise).

## The 7 principles

1. **One deployable, with modules.** A network boundary goes in only where
   scaling or isolation forces one.
   - **Test:** the change adds no deploy unit, or it names the load or the
     isolation that forces one, with a number.
2. **Postgres, with JSONB where the shape is flexible.** No document database:
   Postgres keeps transactions, joins, constraints and one query language.
   - **Test:** new state is a table or a JSONB column in the one database, in
     a statement at the end of `src/lib/schema.ts`, read through `db.ts`.
3. **Tools to find and read, before a retrieval pipeline.** The corpus stays
   in files and tables an agent can search exactly, and embeddings are one
   tool among several (Day 13).
   - **Test:** an agent that needs documents gets tools to search and read
     them; a retrieval pipeline comes only with an eval where it answers
     better than those tools.
4. **Thin routes, plain functions and typed queries.** No controller, service
   and repository layers. The boundaries that matter stay explicit: the
   agent's sandbox, the tool registry and the database module.
   - **Test:** a table read is a route or a page, one function and one query
     parsed by Zod, and no file exists only to call another.
5. **One agent with good tools, or a small fixed pipeline.** A second agent
   goes in only when an eval shows it helps.
   - **Test:** a design with more than one agent cites the eval where it beat
     one agent with the same tools, as `pnpm compare:agents` measured the
     research analyst on Day 26.
6. **What varies by customer, route or version is configuration the code
   reads.** Never a fork of the code, and never logic in the configuration:
   the tools, the document schemas, the workflows and the request's columns
   stay code.
   - **Test:** a new customer, route or prompt version is a change to
     `content/customers/<id>.json`, the routing table or the `prompts` table alone,
     and the code names no company, team or assistant.
7. **Boring technology:** Postgres, a queue, object storage, and a serverless
   or container runtime.
   - **Test:** a new dependency replaces one of WorkBot's, or names what
     these can't do.

## The 4 questions

Ask them of any design, and answer each with a count or a name:

1. **How many places does adding a field touch?** Name the files: a request's
   field touches 9, or 16 when it is required.
2. **What happens when a provider is down?** Name what falls back, to what,
   and what stops.
3. **Can one engineer run the whole thing locally?** Name the commands:
   WorkBot's are `pnpm dev` and `pnpm inngest`.
4. **Can an agent regenerate this part from configuration?** Name the file it
   would change.
