import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

// An MCP server over PostHog's project API, so a Claude Code session can check
// which analytics events fired right after a change. It takes fetch as a
// parameter: the tests pass a fake one and need no network, and the stdio
// entry point (mcp/posthog.ts) passes nothing and gets the real fetch.
//
// Reading events needs a personal API key. The project key that WorkBot
// sends events with can only write them.

export type PostHogApi = {
  // The app host, such as https://us.posthog.com, not the i. ingestion host.
  host: string;
  projectId: string;
  personalKey: string;
  fetch?: typeof fetch;
};

// The parts of PostHog's answers this server reads. Parsing them turns an
// answer of another shape into an error the model can read.
const eventsPage = z.object({
  results: z.array(
    z.object({
      event: z.string(),
      distinct_id: z.string(),
      timestamp: z.string(),
      properties: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
});
const definitionsPage = z.object({
  next: z.string().nullish(),
  results: z.array(
    z.object({ name: z.string(), last_seen_at: z.string().nullable() }),
  ),
});

const MAX_EVENTS = 100;
// Event definitions come 200 to a page. 10 pages hold 2000 event names.
const DEFINITIONS_PER_PAGE = 200;
const MAX_DEFINITION_PAGES = 10;

export function posthogServer(api: PostHogApi): McpServer {
  const server = new McpServer({ name: "workbot-posthog", version: "1.0.0" });
  const send = api.fetch ?? fetch;

  function projectUrl(path: string, params: Record<string, string>): URL {
    const url = new URL(
      `/api/projects/${encodeURIComponent(api.projectId)}/${path}/`,
      api.host,
    );
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }
    return url;
  }

  async function get<T extends z.ZodType>(
    url: URL,
    schema: T,
  ): Promise<z.infer<T>> {
    // The personal key goes only to the API host, also when PostHog's
    // answer names the next page.
    if (url.origin !== new URL(api.host).origin) {
      throw new Error(`Refused to send the personal key to ${url.origin}.`);
    }
    const path = url.pathname;
    const response = await send(url, {
      headers: { Authorization: `Bearer ${api.personalKey}` },
    });
    if (!response.ok) {
      const text = (await response.text()).slice(0, 300);
      throw new Error(`PostHog answered ${response.status}: ${text}`);
    }
    const parsed = schema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error(
        `PostHog's answer from ${path} had an unexpected shape: ${z.prettifyError(parsed.error)}`,
      );
    }
    return parsed.data;
  }

  async function events(filters: {
    event?: string;
    distinctId?: string;
    minutes: number;
    limit: number;
  }) {
    const { results } = await get(
      projectUrl("events", {
        after: minutesAgo(filters.minutes),
        limit: String(filters.limit),
        ...(filters.event && { event: filters.event }),
        ...(filters.distinctId && { distinct_id: filters.distinctId }),
      }),
      eventsPage,
    );
    return results.map((event) => ({
      event: event.event,
      distinctId: event.distinct_id,
      timestamp: event.timestamp,
      properties: withoutPostHogProperties(event.properties),
    }));
  }

  server.registerTool(
    "get-events",
    {
      title: "Get recent events",
      description:
        "Lists recent PostHog events, newest first, with their properties. PostHog's own $ properties are left out. Filter by event name, by visitor (distinct id) and by time window.",
      inputSchema: {
        event: z
          .string()
          .optional()
          .describe("An event name, such as request_submitted"),
        distinctId: z
          .string()
          .optional()
          .describe("A visitor's id: the visitor cookie's value"),
        minutes: z
          .number()
          .int()
          .positive()
          .max(60 * 24 * 7)
          .default(60)
          .describe("How far back to look, in minutes"),
        limit: z.number().int().positive().max(MAX_EVENTS).default(20),
      },
      annotations: { readOnlyHint: true },
    },
    (filters) => respond(() => events(filters)),
  );

  server.registerTool(
    "get-event-definitions",
    {
      title: "Event definitions",
      description:
        "Lists every event name the PostHog project has seen, and when each was last seen, up to 2000 names. truncated is true when there are more.",
      annotations: { readOnlyHint: true },
    },
    () =>
      respond(async () => {
        const definitions: { name: string; lastSeenAt: string | null }[] = [];
        let next: URL | undefined = projectUrl("event_definitions", {
          limit: String(DEFINITIONS_PER_PAGE),
        });
        for (let page = 0; next && page < MAX_DEFINITION_PAGES; page++) {
          const answer: z.infer<typeof definitionsPage> = await get(
            next,
            definitionsPage,
          );
          for (const definition of answer.results) {
            definitions.push({
              name: definition.name,
              lastSeenAt: definition.last_seen_at,
            });
          }
          next = answer.next ? new URL(answer.next) : undefined;
        }
        // truncated: PostHog has more names than the pages read here.
        return { definitions, truncated: next !== undefined };
      }),
  );

  server.registerTool(
    "check-event-fired",
    {
      title: "Check that an event fired",
      description:
        "Answers in one sentence whether PostHog captured an event in the last N minutes, how many times and when last.",
      inputSchema: {
        event: z
          .string()
          .min(1)
          .describe("An event name, such as request_viewed"),
        minutes: z
          .number()
          .int()
          .positive()
          .max(60 * 24 * 7)
          .default(10)
          .describe("How far back to look, in minutes"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ event, minutes }) =>
      respondText(async () => {
        const found = await events({ event, minutes, limit: MAX_EVENTS });
        const window = `the last ${minutes} minute${minutes === 1 ? "" : "s"}`;
        if (found.length === 0) {
          return `No: ${event} was not captured in ${window}.`;
        }
        const times =
          found.length === MAX_EVENTS
            ? `at least ${MAX_EVENTS} times`
            : found.length === 1
              ? "once"
              : `${found.length} times`;
        return `Yes: ${event} fired ${times} in ${window}, most recently at ${found[0].timestamp}.`;
      }),
  );

  return server;
}

function minutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

// PostHog adds its own properties, such as $lib and $ip, which start with $.
function withoutPostHogProperties(properties: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(properties).filter(([name]) => !name.startsWith("$")),
  );
}

// A failed call comes back as a result with isError, so the model can read
// the error and try again, instead of the call itself failing.
async function respond(run: () => Promise<unknown>): Promise<CallToolResult> {
  return respondText(async () => JSON.stringify(await run(), null, 2));
}

async function respondText(
  run: () => Promise<string>,
): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: await run() }] };
  } catch (error) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: error instanceof Error ? error.message : String(error),
        },
      ],
    };
  }
}
