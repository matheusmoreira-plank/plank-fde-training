"use client";

import { useState } from "react";
import { Button } from "@/components/atoms/button";

type Invite = {
  code: string;
  expiresAt: string;
  whatsapp: string | null;
  sms: string | null;
};

// "Continue on your phone": a one-time code for this conversation, which
// sent as "link <code>" from WhatsApp, SMS or Slack within 10 minutes
// carries it on there (src/lib/channels.ts), with links that open WhatsApp
// or the SMS app with the message typed in.
export function ContinueOnPhone({
  conversationId,
}: {
  conversationId: string;
}) {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function ask() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/link`,
        { method: "POST" },
      );
      const body = (await response.json()) as Invite | { error: string };
      if ("error" in body) setError(body.error);
      else setInvite(body);
    } catch {
      setError("WorkBot couldn't make a code. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!invite) {
    return (
      <div className="grid gap-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="justify-start"
          disabled={busy}
          onClick={() => void ask()}
        >
          Continue on your phone
        </Button>
        {error && <p className="px-2 text-xs text-destructive">{error}</p>}
      </div>
    );
  }
  return (
    <div className="grid gap-1 px-2 text-sm" role="status">
      <p>
        Send <span className="font-mono font-medium">link {invite.code}</span>{" "}
        from WhatsApp, SMS or Slack within 10 minutes to carry this conversation
        on there.
      </p>
      <p className="flex gap-3">
        {invite.whatsapp && (
          <a className="underline underline-offset-4" href={invite.whatsapp}>
            Open WhatsApp
          </a>
        )}
        {invite.sms && (
          <a className="underline underline-offset-4" href={invite.sms}>
            Open SMS
          </a>
        )}
      </p>
    </div>
  );
}
