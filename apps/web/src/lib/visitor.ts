import { cookies } from "next/headers";
import { z } from "zod";

// Every visitor gets a random id in this cookie (src/proxy.ts), and analytics
// sends it as the visitor's id. It names a browser profile, never a person:
// a visitor who clears cookies gets a new one.
export const VISITOR_COOKIE = "visitor";

// The cookie arrives from the browser, so only a UUID counts as a visitor id.
export function isVisitorId(value: string | undefined): value is string {
  return z.uuid().safeParse(value).success;
}

// Who is asking, as far as WorkBot can tell until sign-in arrives: the
// visitor cookie's id, or undefined for a request without a valid one, such
// as a curl to the API. Reading cookies is request-time work, so a page calls
// this inside a Suspense boundary.
export async function visitorId(): Promise<string | undefined> {
  const value = (await cookies()).get(VISITOR_COOKIE)?.value;
  return isVisitorId(value) ? value : undefined;
}
