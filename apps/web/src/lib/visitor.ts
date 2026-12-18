import { z } from "zod";

// Every visitor gets a random id in this cookie (src/proxy.ts), and analytics
// sends it as the visitor's id. It names a browser profile, never a person:
// a visitor who clears cookies gets a new one.
export const VISITOR_COOKIE = "visitor";

// The cookie arrives from the browser, so only a UUID counts as a visitor id.
export function isVisitorId(value: string | undefined): value is string {
  return z.uuid().safeParse(value).success;
}
