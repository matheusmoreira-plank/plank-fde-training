import { type McpConnection, McpToolError } from "@/lib/mcp";

// A GitHub MCP server in memory, for the tests: the issues toolset's tools
// that WorkBot calls, answering in the shapes GitHub's server does. Each
// change moves a clock by a second, so updated_at orders the changes, and a
// page holds at most pageSize issues, so the cursor loop runs.

export type FakeIssue = {
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "CLOSED";
  labels: string[];
  assignees: string[];
  created_at: string;
  updated_at: string;
  comments: {
    id: number;
    body: string;
    html_url: string;
    created_at: string;
  }[];
};

export const FAKE_REPOSITORY = { owner: "fieldstone", repo: "tickets" };

const ISSUES = `https://github.com/${FAKE_REPOSITORY.owner}/${FAKE_REPOSITORY.repo}/issues`;

// A cursor holds the last issue's place in the order, its updated_at and
// number, as GitHub's do, so an issue that changes while a pull reads moves
// past it rather than shifting the rest.
function cursorOf(issue: { updated_at: string; number: number }): string {
  return Buffer.from(`${issue.updated_at}|${issue.number}`).toString("base64");
}

function after(
  cursor: unknown,
  issue: { updated_at: string; number: number },
): boolean {
  if (typeof cursor !== "string") return true;
  const [at, number] = Buffer.from(cursor, "base64").toString().split("|");
  return (
    issue.updated_at > at ||
    (issue.updated_at === at && issue.number > Number(number))
  );
}

export function fakeGithub(options: { pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? 2;
  const issues: FakeIssue[] = [];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  // A minute before now, as GitHub's clock keeps the real time: within the
  // margin a pull reads back from the last one's start by, and the hour a
  // look for a write reaches back from its claim, both timed by the
  // database's clock.
  let clock = Math.floor(Date.now() / 1000) * 1000 - 60_000;
  let commentId = 1000;
  const tick = () =>
    new Date((clock += 1000)).toISOString().replace(".000Z", "Z");
  const find = (number: unknown) => {
    const issue = issues.find((entry) => entry.number === number);
    // As GitHub's server answers a number the repository doesn't hold.
    if (!issue) {
      throw new McpToolError(
        "issue_read",
        `failed to get issue: GET https://api.github.com/repos/${FAKE_REPOSITORY.owner}/${FAKE_REPOSITORY.repo}/issues/${String(number)}: 404 Not Found []`,
      );
    }
    return issue;
  };

  // GitHub never gives a deleted issue's number to another.
  let numbered = 0;
  const add = (fields: Partial<FakeIssue> & { title: string }): FakeIssue => {
    const issue: FakeIssue = {
      number: (numbered += 1),
      body: "",
      state: "OPEN",
      labels: [],
      assignees: [],
      comments: [],
      ...fields,
      updated_at: tick(),
      created_at: "",
    };
    issue.created_at = fields.created_at ?? issue.updated_at;
    issues.push(issue);
    return issue;
  };

  const tools: Record<
    string,
    (args: Record<string, unknown>) => unknown | Promise<unknown>
  > = {
    list_issues(args) {
      const since = typeof args.since === "string" ? Date.parse(args.since) : 0;
      // A state asked for by name, as the server takes OPEN or CLOSED;
      // without one, both.
      const state = typeof args.state === "string" ? args.state : undefined;
      const changed = issues
        .filter((issue) => Date.parse(issue.updated_at) >= since)
        .filter((issue) => !state || issue.state === state)
        .sort(
          (a, b) =>
            a.updated_at.localeCompare(b.updated_at) || a.number - b.number,
        );
      const perPage = Math.min(Number(args.perPage ?? 30), pageSize);
      const rest = changed.filter((issue) => after(args.after, issue));
      const page = rest.slice(0, perPage);
      return {
        issues: page.map(({ comments, labels, ...issue }) => ({
          ...issue,
          // GitHub's server leaves labels out when there are none.
          ...(labels.length > 0 ? { labels } : {}),
          created_at: issue.created_at,
          user: { login: "fieldstone-bot" },
          comments: comments.length,
        })),
        pageInfo: {
          endCursor: page.length > 0 ? cursorOf(page[page.length - 1]) : null,
          hasNextPage: rest.length > page.length,
        },
        totalCount: changed.length,
      };
    },
    issue_write(args) {
      if (args.method === "create") {
        const issue = add({
          title: String(args.title),
          body: String(args.body ?? ""),
        });
        return { id: `I_${issue.number}`, url: `${ISSUES}/${issue.number}` };
      }
      const issue = find(args.issue_number);
      if (args.state === "closed") issue.state = "CLOSED";
      if (args.state === "open") issue.state = "OPEN";
      if (typeof args.title === "string") issue.title = args.title;
      issue.updated_at = tick();
      return { id: `I_${issue.number}`, url: `${ISSUES}/${issue.number}` };
    },
    add_issue_comment(args) {
      const issue = find(args.issue_number);
      const id = (commentId += 1);
      const html_url = `${ISSUES}/${issue.number}#issuecomment-${id}`;
      issue.updated_at = tick();
      issue.comments.push({
        id,
        body: String(args.body),
        html_url,
        created_at: issue.updated_at,
      });
      return { id: String(id), url: html_url };
    },
    issue_read(args) {
      const issue = find(args.issue_number);
      // As GitHub's server answers WorkBot's connection: the issue itself,
      // its comments counted and left out when there are none, and a bare
      // list of comments.
      if (args.method === "get") {
        const { comments, ...rest } = issue;
        return {
          ...rest,
          ...(comments.length > 0 ? { comments: comments.length } : {}),
          html_url: `${ISSUES}/${issue.number}`,
        };
      }
      if (args.method !== "get_comments") return issue;
      const perPage = Number(args.perPage ?? 30);
      const page = Number(args.page ?? 1);
      return issue.comments.slice((page - 1) * perPage, page * perPage);
    },
  };

  // The tools as they were, for a test that replaces one and calls it.
  const original = { ...tools };

  const connection: McpConnection = {
    tools: Object.keys(tools).map((name) => ({
      name,
      description: "",
      inputSchema: {},
    })),
    async call(name, args) {
      calls.push({ name, args });
      const run = tools[name];
      if (!run) throw new Error(`Unknown tool ${name}`);
      return JSON.stringify(await run(args));
    },
    close: async () => {},
  };

  return {
    connection,
    issues,
    calls,
    add,
    // Closes an issue in GitHub, as a person would.
    close(number: number) {
      const issue = find(number);
      issue.state = "CLOSED";
      issue.updated_at = tick();
    },
    // Edits an issue in GitHub, as a person would.
    edit(number: number, fields: Partial<Omit<FakeIssue, "number">>) {
      Object.assign(find(number), fields, { updated_at: tick() });
    },
    // Deletes an issue in GitHub, which no list shows after.
    remove(number: number) {
      issues.splice(issues.indexOf(find(number)), 1);
    },
    // Replaces a tool, such as one that fails after it writes.
    replace(name: string, run: (args: Record<string, unknown>) => unknown) {
      tools[name] = run;
    },
    original,
  };
}
