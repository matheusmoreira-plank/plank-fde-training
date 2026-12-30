import { after } from "next/server";
import { slackBot } from "@/lib/bot";
import { errorResponse } from "./types";

// Slack's events, through the Chat SDK (src/lib/bot.ts): it checks the
// signature, answers the URL check, and runs the reply after the response,
// within Slack's 3 seconds.
export async function POST(request: Request) {
  const bot = slackBot();
  if (!bot) {
    return Response.json(
      errorResponse.parse({
        error:
          "Slack isn't configured: set SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET.",
      }),
      { status: 503 },
    );
  }
  return bot.webhooks.slack(request, {
    waitUntil: (task) => after(() => task),
  });
}
