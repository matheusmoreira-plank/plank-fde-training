"use server";

import { redirect } from "next/navigation";
import { setSessionCookie, startSession } from "@/lib/auth";
import { safeNext } from "@/lib/auth-model";

export type SignInState = { error?: string };

// Exchanges a key for a 7-day session, then returns to the page asked
// for, when it is on this site.
export async function signIn(
  _state: SignInState,
  formData: FormData,
): Promise<SignInState> {
  const key = String(formData.get("key") ?? "");
  const session = key.trim() ? await startSession(key) : null;
  if (!session)
    return {
      error:
        "That key isn't a live one. Check it, or ask an admin for a new one.",
    };
  await setSessionCookie(session.token, session.expiresAt);
  redirect(safeNext(String(formData.get("next") ?? "")));
}
