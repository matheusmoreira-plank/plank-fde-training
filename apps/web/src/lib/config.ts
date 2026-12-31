// The only module that reads process.env (ESLint enforces this). Vercel sets
// VERCEL_ENV and VERCEL_GIT_COMMIT_SHA at build time and at runtime, and an
// image sets APP_ENV and COMMIT_SHA; locally none is set, so they fall back
// to values that say "not deployed".
// DATABASE_URL is a postgres:// URL, memory:// in the tests, or unset for the
// embedded database (see src/lib/db.ts). Without POSTHOG_KEY, a PostHog
// project key, analytics sends nothing (see src/lib/analytics.tsx).

const ENVIRONMENTS = ["production", "preview", "development"] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

function readEnvironment(value: string | undefined): Environment {
  return (
    ENVIRONMENTS.find((environment) => environment === value) ?? "development"
  );
}

export const config = {
  // A container sets APP_ENV, as it has no VERCEL_ENV.
  environment: readEnvironment(process.env.VERCEL_ENV || process.env.APP_ENV),
  // The commit the build came from: COMMIT_SHA, which an image is built
  // with (Dockerfile), then Vercel's own.
  commit:
    (process.env.COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA)?.slice(
      0,
      7,
    ) || "local",
  // A direct connection first, where a platform sets a pooled one beside
  // it: WorkBot sets its tenant and role per session, takes advisory locks
  // and listens for notifications, which a transaction pooler carries none
  // of (docs/deploy.md).
  // An explicit memory:// wins, as the tests set it, so no direct URL in
  // the shell can point them at a real database.
  databaseUrl:
    process.env.DATABASE_URL === "memory://"
      ? "memory://"
      : process.env.DATABASE_URL_UNPOOLED ||
        process.env.DATABASE_URL ||
        undefined,
  // A Playwright browser server to connect to, such as ws://browser:3000/,
  // in place of the machine's Chrome, which no container or function has
  // (src/lib/browser.ts).
  browserUrl: process.env.BROWSER_URL || undefined,
  // The public site's address (apps/site), whose pages count as WorkBot's
  // when an answer engine cites them (src/lib/citations.ts); the
  // repository counts too, with or without it.
  siteUrl: process.env.SITE_URL || undefined,
  // Outreach (src/lib/outreach.ts): the sender and postal address every
  // message carries, and the secret its unsubscribe links are signed with.
  // Without all 3, no message is made.
  outreach: {
    sender: process.env.OUTREACH_SENDER || undefined,
    postalAddress: process.env.OUTREACH_POSTAL_ADDRESS || undefined,
    unsubscribeSecret: process.env.UNSUBSCRIBE_SECRET || undefined,
  },
  // The egress proxy every call out of the deployment goes through (Day 36,
  // infra/egress), such as http://egress:3128: Node's own fetch reads it
  // itself once NODE_USE_ENV_PROXY=1 is set, and the pages WorkBot reads
  // and the browser agent's boundary send their traffic through it too.
  egressProxy: process.env.HTTPS_PROXY || process.env.https_proxy || undefined,
  // The parent domain the session cookie covers, such as workbot.example,
  // when the realtime server has a host of its own; without it, the cookie
  // goes back only to the host that set it.
  cookieDomain: process.env.COOKIE_DOMAIN || undefined,
  // Which customer this deployment serves: its file in content/customers/.
  // next.config.ts inlines it at build, so the browser and the server read
  // the same one.
  customer: process.env.CUSTOMER || "fieldstone-supply",
  // The runtime a server's code runs in, nodejs or edge (src/instrumentation.ts).
  nextRuntime: process.env.NEXT_RUNTIME,
  // WorkBot's own address, for a link read outside its pages, such as a
  // request's in a ticket search: APP_URL when set, as for a deployment
  // with a database of its own, else production's on Vercel, as every
  // deployment shares its database, or the local server's.
  appUrl:
    process.env.APP_URL?.trim().replace(/\/+$/, "") ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : `http://localhost:${process.env.PORT || 3000}`),
  // The secret GitHub signs each webhook delivery with
  // (src/lib/github-webhook.ts); without it, the webhook takes none.
  githubWebhookSecret: process.env.GITHUB_WEBHOOK_SECRET || undefined,
  posthog: {
    key: process.env.POSTHOG_KEY || undefined,
    host: process.env.POSTHOG_HOST || "https://us.i.posthog.com",
  },
  // Model providers (src/lib/providers.ts). A provider without its key fails
  // at its first call, not at startup.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  openaiApiKey: process.env.OPENAI_API_KEY || undefined,
  // Without it, WorkBot has no web_search tool (src/lib/tools.ts).
  braveSearchKey: process.env.BRAVE_SEARCH_KEY || undefined,
  // Without it, the knowledge base is searched by its words only
  // (src/lib/embeddings.ts).
  voyageApiKey: process.env.VOYAGE_API_KEY || undefined,
  // The customer's ticketing system (src/lib/github.ts): a GitHub token that
  // can read and write the issues of one repository, and that repository, as
  // owner/name. Without both, WorkBot has no ticket tools and syncs nothing.
  githubToken: process.env.GITHUB_TOKEN || undefined,
  githubRepo: process.env.GITHUB_REPO || undefined,
  // The key that seals people's integration tokens at rest
  // (src/lib/secrets.ts), 32 bytes in base64, and during a rotation the key
  // before it, which still opens what it sealed. Without SECRETS_KEY, no
  // one can connect a token of their own.
  secretsKey: process.env.SECRETS_KEY || undefined,
  secretsKeyPrevious: process.env.SECRETS_KEY_PREVIOUS || undefined,
  // SMS and WhatsApp through Twilio (src/lib/twilio.ts): the account and its
  // auth token, which signs each webhook and authenticates each send; the
  // numbers WorkBot writes from, as +15105550100 and whatsapp:+15105550100;
  // the approved template for WhatsApp outside its 24-hour window, as a
  // Content SID; and the API's host, which a regional host or a stand-in for
  // the tests replaces. Without the account, a reply fails at once, with
  // that reason on /admin/channels.
  twilio: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || undefined,
    authToken: process.env.TWILIO_AUTH_TOKEN || undefined,
    smsFrom: process.env.TWILIO_SMS_FROM || undefined,
    whatsappFrom: process.env.TWILIO_WHATSAPP_FROM || undefined,
    whatsappTemplate: process.env.TWILIO_WHATSAPP_TEMPLATE || undefined,
    apiUrl: (process.env.TWILIO_API_URL || "https://api.twilio.com").replace(
      /\/+$/,
      "",
    ),
  },
  // Live calls over WebSockets (src/lib/realtime.ts, pnpm realtime), on a
  // server of their own: its port, its public address for the pages, as
  // ws://localhost:3301, and the secret that signs a staff member's token
  // for it. Without the address, the voice line publishes nothing and
  // /admin/calls says the server isn't configured.
  realtime: {
    port: Number(process.env.PORT || 3301),
    url: process.env.REALTIME_URL || undefined,
    secret: process.env.REALTIME_SECRET || undefined,
  },
  // Slack through the Chat SDK (src/lib/bot.ts): the bot's token and the
  // app's signing secret. Without both, /api/webhooks/slack answers 503.
  slack: {
    botToken: process.env.SLACK_BOT_TOKEN || undefined,
    signingSecret: process.env.SLACK_SIGNING_SECRET || undefined,
  },
  // Overrides of the routing table (src/lib/routing.ts), as
  // task=provider/size pairs such as "chat=anthropic/small", each in place of
  // its task's first route.
  routes: process.env.ROUTES || undefined,
  // A rehearsed outage (src/lib/routing.ts): a provider's name or a model id,
  // whose every call then fails with a 503 before the network.
  outage: process.env.OUTAGE || undefined,
  // Whether a task's routes stand behind its first (src/lib/routing.ts), as
  // they do unless FALLBACK is "off", as the live suite sets it so each test
  // runs on the model it names.
  fallback: process.env.FALLBACK !== "off",
  // The web chat (src/lib/chat.ts).
  chat: {
    // The history's token budget (src/lib/context.ts), when not the default.
    contextBudget:
      Number.parseInt(process.env.CHAT_CONTEXT_BUDGET ?? "", 10) || undefined,
  },
  // Inngest, the workflow engine (src/inngest/client.ts). Without the signing
  // key the client is in dev mode, against the dev server that pnpm inngest
  // starts. On Vercel, Inngest's integration sets both keys.
  inngest: {
    eventKey: process.env.INNGEST_EVENT_KEY || undefined,
    signingKey: process.env.INNGEST_SIGNING_KEY || undefined,
    // A self-hosted engine's address, such as http://inngest:8288; Inngest
    // Cloud's without it.
    baseUrl: process.env.INNGEST_BASE_URL || undefined,
  },
  // The model spend over a day, in dollars, past which the hourly watch
  // (src/inngest/watch.ts) alerts ops.
  alertDailyDollars:
    Number.parseFloat(process.env.ALERT_DAILY_DOLLARS ?? "") || 5,
  // The largest file WorkBot takes, a recording or a document. Vercel's
  // functions take a request body of at most 4.5 MB, whatever Next.js
  // allows, so a deployment takes 4 MB; elsewhere the Server Actions limit
  // in next.config.ts, 50 MB, applies.
  uploadLimitBytes: process.env.VERCEL ? 4_000_000 : 50_000_000,
  // Where a terminal program was run from (cli/), as pnpm, which runs the
  // script in apps/web, says in INIT_CWD, so a path given there resolves
  // from there. Unset when the program runs without pnpm.
  callerDir: process.env.INIT_CWD || undefined,
  // The environment for the reply pipeline's Claude Code process
  // (src/lib/explainer.ts): this one, without ANTHROPIC_API_KEY, so Claude
  // Code signs in as it does on this machine rather than billing the key.
  agentSdkEnv: Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name !== "ANTHROPIC_API_KEY",
    ),
  ),
};
