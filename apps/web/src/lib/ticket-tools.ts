import { z } from "zod";
import { customer } from "@/lib/customer";
import { githubRepository, type Repository } from "@/lib/github";
import { type McpConnection, withMcp } from "@/lib/mcp";
import { tool, type Tool } from "@/lib/tool";
import {
  type Filing,
  type FilingKind,
  issuePages,
  linkOf,
  LookExhausted,
  NothingWritten,
  once,
  type OnceResult,
  searchCopy,
  signature,
  signedInCopy,
  signedWith,
  sourceOf,
} from "@/lib/tickets";
import { WORKBOT } from "@/lib/unified";

// The 3 tools the model sees for the customer's ticketing system, in place
// of the vendor server's 10: they say what WorkBot means, and the adapter
// supplies the vendor's methods and arguments. find_ticket reads the copy;
// file_ticket and comment_on_ticket write through the server, once per
// idempotency key (once in src/lib/tickets.ts), can run as a dry run, and
// ask the person first. No tool closes, reassigns or deletes a ticket.

// Asks the person whether a write may go ahead, with what it would do.
export type Confirm = (question: string) => Promise<boolean>;

// A text as a question shows it: the control characters but the line
// break and the tab written out, such as \x1b or \r, so one that moves the
// cursor or colors the terminal can't make the person read other than what
// is posted.
export function visible(text: string): string {
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, (mark) =>
    mark === "\r"
      ? "\\r"
      : `\\x${mark.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

// One question at a time: the model can ask for 2 writes in one turn, which
// run at once, and a terminal's readline keeps one pending question, so the
// second would never be answered. Each waits for the answer before it.
export function oneAtATime(confirm: Confirm): Confirm {
  let last: Promise<unknown> = Promise.resolve();
  return (question) => {
    const answer = last.then(() => confirm(question));
    last = answer.catch(() => undefined);
    return answer;
  };
}

// What names a write: a request's id, an invoice number or the like.
const KEY = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._:#/-]{0,99}$/,
    "A key is up to 100 letters, digits and . _ : # / -, such as REQ-88.",
  )
  .describe(
    "What the write is about, such as a request's id (REQ-88) or an invoice number: the same key again returns the first write instead of making a second",
  );

const DRY_RUN = z
  .boolean()
  .default(false)
  .describe("true describes the write and makes none");

// An issue's or a comment's answer from GitHub's server: an id and a link.
const written = z.object({ url: z.url() });

// The issue a link points to: its number is the link's last path segment.
function numberOf(link: string): number {
  const number = Number(new URL(link).pathname.split("/").at(-1));
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`GitHub's answer named no issue: ${link}`);
  }
  return number;
}

// issue_read's answers, which GitHub's remote server gives in 2 shapes: on
// WorkBot's connection, the issue itself and a bare list of comments, and
// on the server Claude Code's sessions reach, each wrapped, as { issue }
// and { comments } (both checked on 29 Dec). Each is read either way.
// get: the issue's link, which says whether the number is an issue's or a
// pull request's, and its count of comments, left out when there are none.
const issueAnswer = z.preprocess(
  (answer) =>
    answer && typeof answer === "object" && "issue" in answer
      ? answer.issue
      : answer,
  z.object({
    html_url: z.url(),
    comments: z.number().int().nonnegative().default(0),
  }),
);

// get_comments: a page of an issue's comments.
const commentPage = z.preprocess(
  (answer) =>
    answer && typeof answer === "object" && "comments" in answer
      ? answer.comments
      : answer,
  z.array(
    z.object({
      id: z.number().int(),
      body: z.string(),
      html_url: z.url(),
      created_at: z.iso.datetime(),
    }),
  ),
);
const COMMENTS_PER_PAGE = 100;
const MAX_COMMENT_PAGES = 50;

// The most pages of issues a look for a lost filing reads, each of up to
// 100 issues changed since the claim, less the skew.
const MAX_FILED_PAGES = 20;

// Looks back an hour before the first claim, for the clocks' skew.
const SKEW_MS = 60 * 60_000;

// The issue filed under a key since a time, found by its signature line.
// GitHub's since reads the last change, so an older issue signed with the
// key, edited since, comes too: only one created since the first claim,
// less the hour of skew, is this write.
async function findFiled(
  mcp: McpConnection,
  repository: Repository,
  key: string,
  since: Date,
): Promise<Filing | undefined> {
  const from = since.getTime() - SKEW_MS;
  // The earliest created of them, over every page: a ticket made since
  // that pastes another's body carries its signature too, and comes after.
  let earliest: { number: number; created: number } | undefined;
  // Every signed issue the server listed, ruled on here whatever its age.
  const listed: number[] = [];
  let pages = 0;
  for await (const { issues, next } of issuePages(mcp, repository, {
    since: new Date(from).toISOString(),
  })) {
    const signed = issues.filter((entry) =>
      signedWith(entry.body, "ticket", key),
    );
    listed.push(...signed.map((entry) => entry.number));
    // A signed issue with no creation time may be this write, so the look
    // can't say, and fails, which keeps the claim.
    const undated = signed.find((entry) => entry.created_at === undefined);
    if (undated) {
      throw new Error(
        `WorkBot couldn't tell when #${undated.number}, signed with ${key}, was filed, so it files nothing.`,
      );
    }
    for (const entry of signed) {
      const created = Date.parse(entry.created_at ?? "");
      // GitHub's times are to the second, so in a tie the lower number,
      // filed first, wins.
      if (
        created >= from &&
        (!earliest ||
          created < earliest.created ||
          (created === earliest.created && entry.number < earliest.number))
      ) {
        earliest = { number: entry.number, created };
      }
    }
    // A look that can't read every change since the claim can't say, and
    // fails, which keeps the claim.
    pages += 1;
    if (next && pages >= MAX_FILED_PAGES) {
      throw new LookExhausted(
        `WorkBot couldn't finish looking for its filing under ${key}: over ${MAX_FILED_PAGES} pages of issues changed since, so it files nothing.`,
      );
    }
  }
  // The copy may hold one GitHub no longer lists, as one transferred away,
  // which was the first: then only a person can say where the write went,
  // whatever the server lists now, as a later issue may paste its text.
  const copied = await signedInCopy(sourceOf(repository), key, {
    since: new Date(from),
    except: listed,
  });
  if (copied !== undefined) {
    throw new LookExhausted(
      `the copy holds #${copied}, signed with ${key}, which GitHub no longer lists here`,
    );
  }
  return (
    earliest && {
      number: earliest.number,
      link: linkOf(repository, earliest.number),
    }
  );
}

// The comment posted on an issue under a key since a time, found by its
// signature line. Comments come oldest first, by page number, so the look
// reads from the last page back, and stops at a page whose comments all
// came before the first claim, less the hour of skew, as every page before
// it is older still. Read that way, a comment deleted meanwhile moves the
// rest back into pages still to read, so none passes unread, and a comment
// added after the count goes at the end. A page shorter than the count
// says, or a look that reaches the page limit with newer comments still
// before it, can't say, and fails, which keeps the claim.
async function findPosted(
  mcp: McpConnection,
  repository: Repository,
  number: number,
  key: string,
  since: Date,
): Promise<Filing | undefined> {
  const from = since.getTime() - SKEW_MS;
  const issue = issueAnswer.parse(
    JSON.parse(
      await mcp.call("issue_read", {
        method: "get",
        owner: repository.owner,
        repo: repository.repo,
        issue_number: number,
      }),
    ),
  );
  // A transferred issue answers with its new place, whose comments aren't
  // this ticket's to record: only a person can settle where the write went.
  if (
    issue.html_url.toLowerCase() !== linkOf(repository, number).toLowerCase()
  ) {
    throw new LookExhausted(
      `#${number} has moved to ${issue.html_url} since the comment was claimed`,
    );
  }
  const last = Math.ceil(issue.comments / COMMENTS_PER_PAGE);
  let earliest: { created: number; id: number; link: string } | undefined;
  for (let page = last, read = 0; page >= 1; page -= 1, read += 1) {
    if (read === MAX_COMMENT_PAGES) {
      throw new LookExhausted(
        `WorkBot couldn't finish looking for its comment on #${number}, which has over ${COMMENTS_PER_PAGE * MAX_COMMENT_PAGES} comments since the claim, so it posts nothing.`,
      );
    }
    const comments = commentPage.parse(
      JSON.parse(
        await mcp.call("issue_read", {
          method: "get_comments",
          owner: repository.owner,
          repo: repository.repo,
          issue_number: number,
          page,
          perPage: COMMENTS_PER_PAGE,
        }),
      ),
    );
    // The earliest signed one, the lower id in a tie, read on to the stop:
    // a later comment that copies the first's text carries its signature.
    for (const entry of comments) {
      const created = Date.parse(entry.created_at);
      if (
        created >= from &&
        signedWith(entry.body, "comment", key) &&
        (!earliest ||
          created < earliest.created ||
          (created === earliest.created && entry.id < earliest.id))
      ) {
        earliest = { created, id: entry.id, link: entry.html_url };
      }
    }
    const expected =
      page < last
        ? COMMENTS_PER_PAGE
        : issue.comments - (last - 1) * COMMENTS_PER_PAGE;
    if (comments.length < expected) {
      throw new Error(
        `#${number}'s comments came back fewer than counted while WorkBot looked for its own, so it posts nothing.`,
      );
    }
    if (comments.every((entry) => Date.parse(entry.created_at) < from)) break;
  }
  return earliest && { number, link: earliest.link };
}

// What the model hears about a write, made, repeated or in flight.
function told(
  kind: FilingKind,
  key: string,
  result: OnceResult,
  place: string,
): string {
  const what = kind === "ticket" ? "Filed" : "Commented on";
  const again = kind === "ticket" ? "file_ticket" : "comment_on_ticket";
  switch (result.status) {
    case "made":
      return `${what} #${result.filing.number}: ${result.filing.link}`;
    case "found":
      return `${what} #${result.filing.number} under ${key}, found in the ticketing system after a write whose answer was lost: ${result.filing.link}. Nothing new was written.`;
    case "repeated":
      return `Already done under ${key}: #${result.filing.number}, ${result.filing.link}. Nothing new was written.`;
    // The same call again is what settles it: it returns the write once
    // recorded, and after 5 minutes looks for it, writing only if it's
    // missing. find_ticket reads no comments, and a copy pulled since.
    case "in-flight":
      return `A write under ${key} is still running, or stopped before its answer came. Call ${again} again with the same key in a few minutes: it returns the write once it is recorded, or looks for it and writes only if it's missing.`;
    case "unsettled":
      return `WorkBot can't tell whether the write under ${key} went through (${result.reason}). A person has to look in ${place} for one signed with ${key}; until then nothing more is written under it, and calling again won't settle it.`;
    case "unknown":
      return `The write under ${key} may or may not have gone through (${result.reason}). Call ${again} again with the same key in a few minutes, never another key: it looks for the write and makes it only if it's missing.`;
  }
}

// connect opens a connection that can write, for a confirmed write alone;
// read, one that can't, for the looks after a lost answer, so a look never
// holds a write's rights.
export function ticketTools(
  connect: () => Promise<McpConnection>,
  options: {
    repository?: Repository;
    confirm?: Confirm;
    read?: () => Promise<McpConnection>;
  } = {},
): Tool[] {
  const repository = options.repository ?? githubRepository();
  const read = options.read ?? connect;
  if (!repository) return [];
  const place = `${repository.owner}/${repository.repo}`;
  const source = sourceOf(repository);
  // A write the person didn't agree to never starts. With no one to ask,
  // as in a run with no terminal, nothing is written.
  const agreed = async (question: string) => {
    if (!(await (options.confirm?.(question) ?? Promise.resolve(false)))) {
      throw new NothingWritten(
        "The person didn't agree, so nothing was written.",
      );
    }
  };
  // Refuses a number that names a pull request, which GitHub's server
  // answers with a pull request's link (checked on 29 Dec).
  // On the connection given, or a read one of its own.
  const mustBeIssue = async (number: number, on?: McpConnection) => {
    const get = (mcp: McpConnection) =>
      mcp.call("issue_read", {
        method: "get",
        owner: repository.owner,
        repo: repository.repo,
        issue_number: number,
      });
    const issue = issueAnswer.parse(
      JSON.parse(await (on ? get(on) : withMcp(read, get))),
    );
    if (new URL(issue.html_url).pathname.split("/").at(-2) !== "issues") {
      throw new NothingWritten(
        `#${number} in ${place} is a pull request, not a ticket, so nothing was posted.`,
      );
    }
    // A transferred issue answers with its new place: the comment would go
    // there, not to the ticket the person is asked about.
    if (
      issue.html_url.toLowerCase() !== linkOf(repository, number).toLowerCase()
    ) {
      throw new NothingWritten(
        `#${number} in ${place} has moved to ${issue.html_url}, so nothing was posted.`,
      );
    }
  };
  // A connection that fails to open reaches nothing, so its write never
  // started.
  const opened = (work: (mcp: McpConnection) => Promise<Filing>) =>
    withMcp(
      () =>
        connect().catch((cause: unknown) => {
          throw new NothingWritten(
            `WorkBot couldn't reach the ticketing system: ${cause instanceof Error ? cause.message : String(cause)}`,
            { cause, failed: true },
          );
        }),
      work,
    );
  const run = async (
    kind: FilingKind,
    key: string,
    steps: Parameters<typeof once>[1],
  ) => {
    try {
      return told(kind, key, await once({ source, kind, key }, steps), place);
    } catch (error) {
      // A declined write is the tool's answer; a failed one fails the call,
      // so the model and the terminal see it failed.
      if (error instanceof NothingWritten && !error.failed) {
        return error.message;
      }
      throw error;
    }
  };

  return [
    tool({
      name: "find_ticket",
      description: `Searches WorkBot's copy of the company's ticketing system (GitHub issues in ${place}), and the requests filed in WorkBot, for the tickets whose title or body holds every word given, and returns up to 10 issues and 10 requests, each with its number or request id, state, title and link, a request with its team, and when the issues were last pulled. Call it before file_ticket, to see whether the issue is filed already, and to answer a question about tickets. The issues are pulled every 15 minutes, and the requests copied as often, so a ticket filed in the last minutes may be missing.`,
      input: z.object({
        words: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .describe(
            `The words to find, such as a few from a title like "${customer.examples.title}"`,
          ),
      }),
      async run({ words }) {
        // The repository's issues, and the requests WorkBot filed.
        const { tickets, syncs } = await searchCopy(words, {
          sources: [source, WORKBOT],
        });
        // The pull's time is the issues' age alone: the requests are
        // copied at every sync, whether or not the pull worked. A pull
        // stopped at a limit leaves the issues short, and says so.
        const sync = syncs.find((entry) => entry.source === source);
        const age = !sync
          ? "The issues haven't been pulled yet."
          : sync.complete
            ? `The issues were pulled at ${sync.pulledAt}.`
            : `The issues were pulled at ${sync.pulledAt}, and are still filling: the pull reads the oldest changes first, so the newest issues and changes may be missing.`;
        if (tickets.length === 0) {
          return `No ticket in the copy holds every word of "${words}". ${age}`;
        }
        return [
          ...tickets.map((ticket) =>
            ticket.source === WORKBOT
              ? `Request ${ticket.key} [${ticket.state}, ${ticket.team ?? "no team"}] ${ticket.title}: ${ticket.link}`
              : `#${ticket.key} [${ticket.state}] ${ticket.title}: ${ticket.link}`,
          ),
          age,
        ].join("\n");
      },
    }),
    tool({
      name: "file_ticket",
      description: `Files a ticket in the company's ticketing system (GitHub issues in ${place}), which everyone with access to it can see. Call find_ticket first, and file only for work someone has to do, never for a question you can answer. The same key again returns the first filing instead of a second. dry_run: true describes the filing and makes none. Put nothing personal in the title or body, such as a salary, an address or a health matter. The body ends with a line that names ${customer.assistant} and the key. The person is asked before it files.`,
      input: z.object({
        title: z.string().trim().min(1).max(200),
        body: z.string().trim().min(1).max(4_000),
        key: KEY,
        dry_run: DRY_RUN,
      }),
      async run({ title, body, key, dry_run }) {
        const line = signature("ticket", key);
        const text = `${body}\n\n${line}`;
        if (dry_run) {
          return `Dry run: this would file "${title}" in ${place}, with this body:\n${text}\nNothing was filed.`;
        }
        return run("ticket", key, {
          // The question holds what would be published, as the model wrote
          // it, so the person approves the text, not a summary.
          ask: () =>
            agreed(
              `File this ticket in ${place} under ${key}?\n\n${visible(title)}\n\n${visible(text)}\n`,
            ),
          write: (held) =>
            opened(async (mcp) => {
              await held();
              const { url } = written.parse(
                JSON.parse(
                  await mcp.call("issue_write", {
                    method: "create",
                    owner: repository.owner,
                    repo: repository.repo,
                    title,
                    body: text,
                  }),
                ),
              );
              return { number: numberOf(url), link: url };
            }),
          find: (since) =>
            withMcp(read, (mcp) => findFiled(mcp, repository, key, since)),
        });
      },
    }),
    tool({
      name: "comment_on_ticket",
      description: `Adds a comment to a ticket in the company's ticketing system (GitHub issues in ${place}), which everyone with access to it can see. Call find_ticket first for the ticket's number. The same key again returns the first comment instead of a second. dry_run: true describes the comment and makes none. Put nothing personal in it, such as a salary, an address or a health matter. The comment ends with a line that names ${customer.assistant} and the key. The person is asked before it posts.`,
      input: z.object({
        number: z.number().int().positive().describe("The ticket's number"),
        text: z.string().trim().min(1).max(4_000),
        key: KEY,
        dry_run: DRY_RUN,
      }),
      async run({ number, text, key, dry_run }) {
        const line = signature("comment", key);
        const body = `${text}\n\n${line}`;
        if (dry_run) {
          return `Dry run: this would comment on #${number} in ${place}:\n${body}\nNothing was posted.`;
        }
        return run("comment", key, {
          // A ticket first: GitHub numbers pull requests with its issues, and
          // takes a comment on either, so a pull request's number would post
          // on a code review the person thought a ticket.
          ask: async () => {
            await mustBeIssue(number);
            await agreed(
              `Post this comment on #${number} in ${place} under ${key}?\n\n${visible(body)}\n`,
            );
          },
          target: number,
          write: (held) =>
            opened(async (mcp) => {
              // Again after the answer, which can take any time: an issue
              // moved meanwhile would take the comment elsewhere. Nothing is
              // posted yet, so a check that fails gives the key back.
              await mustBeIssue(number, mcp).catch((cause: unknown) => {
                if (cause instanceof NothingWritten) throw cause;
                throw new NothingWritten(
                  `WorkBot couldn't check #${number} before posting: ${cause instanceof Error ? cause.message : String(cause)}`,
                  { cause, failed: true },
                );
              });
              await held();
              const { url } = written.parse(
                JSON.parse(
                  await mcp.call("add_issue_comment", {
                    owner: repository.owner,
                    repo: repository.repo,
                    issue_number: number,
                    body,
                  }),
                ),
              );
              return { number, link: url };
            }),
          // Where the first write under the key went, which a later call
          // may name differently.
          find: (since, target) =>
            withMcp(read, (mcp) =>
              findPosted(mcp, repository, target ?? number, key, since),
            ),
        });
      },
    }),
  ];
}
