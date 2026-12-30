import { headers } from "next/headers";
import { after, connection } from "next/server";
import { Suspense } from "react";
import { config } from "@/lib/config";
import { visitorId } from "@/lib/visitor";

// Product analytics for the intake funnel, sent to PostHog from the server.
// Event names are snake_case, and properties name records, such as requestId
// and team, never a person. The visitor's id is the random one in the
// visitor cookie (src/proxy.ts).

// The funnel, in order. request_submit_failed is a try at filing that the
// form sent back with errors, and request_list_viewed is the list a visitor
// lands on after filing, where they open the request.
export const FUNNEL_EVENTS = [
  "request_form_viewed",
  "request_submit_failed",
  "request_submitted",
  "request_list_viewed",
  "request_viewed",
  "request_status_changed",
  "request_investigated",
  "recording_attached",
  // From the analytics consumer of request.created (src/lib/events.ts), for
  // every request however it was filed.
  "request_created",
] as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];
export type EventProperties = Record<string, string | number | boolean>;

// Posts the event to PostHog's capture endpoint after the response is sent,
// so the page never waits for PostHog. Without POSTHOG_KEY it does nothing.
export async function track(
  event: FunnelEvent,
  properties: EventProperties = {},
): Promise<void> {
  if (!config.posthog.key) return;

  // Only a real request counts. Partial Prefetching renders a page's shell
  // with the visitor's cookies, so a link to the form would otherwise count
  // a view nobody made, and read the clock while prerendering. connection()
  // stops prerendering here.
  await connection();

  // A Server Component can't read cookies inside after(), so the id is read
  // here. A request that skipped the proxy has no id, so it gets a new one.
  const distinctId = (await visitorId()) ?? crypto.randomUUID();
  const timestamp = new Date().toISOString();

  after(async () => {
    try {
      await capture(event, properties, distinctId, timestamp);
    } catch (error) {
      if (error instanceof PostHogRefused) console.error(error.message);
      else console.error(`PostHog did not receive ${event}.`, error);
    }
  });
}

// Posts one event to PostHog now, outside any request, as a job does
// (src/lib/events.ts). It throws when PostHog doesn't take it, so a job can
// try again; without a key, it posts nothing.
export async function capture(
  event: FunnelEvent,
  properties: EventProperties,
  distinctId: string,
  timestamp = new Date().toISOString(),
): Promise<void> {
  const { key, host } = config.posthog;
  if (!key) return;
  const response = await fetch(new URL("/i/v0/e/", host), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: key,
      event,
      distinct_id: distinctId,
      // No person profile: the id stands for a browser, not a person.
      properties: { ...properties, $process_person_profile: false },
      timestamp,
    }),
  });
  if (!response.ok) {
    throw new PostHogRefused(
      `PostHog answered ${response.status} to ${event}.`,
    );
  }
}

export class PostHogRefused extends Error {}

// Records that someone opened a page. A Server Action that calls refresh()
// renders the page again inside the action's own request, which Next.js
// marks with the Next-Action header, and that is not a new view.
export async function trackView(
  event: FunnelEvent,
  properties: EventProperties = {},
): Promise<void> {
  if (!config.posthog.key) return;
  if ((await headers()).has("next-action")) return;
  await track(event, properties);
}

// Records a page view. With Cache Components, reading cookies is
// request-time work, so it runs inside its own Suspense boundary and the
// page around it still prerenders.
export function Track({
  event,
  properties,
}: {
  event: FunnelEvent;
  properties?: EventProperties;
}) {
  return (
    <Suspense fallback={null}>
      <Capture event={event} properties={properties} />
    </Suspense>
  );
}

async function Capture({
  event,
  properties,
}: {
  event: FunnelEvent;
  properties?: EventProperties;
}) {
  await trackView(event, properties);
  return null;
}
