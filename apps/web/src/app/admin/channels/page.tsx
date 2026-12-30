import type { Metadata } from "next";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { CHANNEL_LABELS } from "@/lib/channel-model";
import { listSenders } from "@/lib/channels";
import { config } from "@/lib/config";
import { Guarded } from "@/lib/guard";
import { listOutbound } from "@/lib/outbound";

export const metadata: Metadata = { title: "Channels" };

const at = (iso: string | null) =>
  iso ? `${iso.slice(0, 16).replace("T", " ")} UTC` : "never";

function ChannelsPage() {
  const twilio = Boolean(config.twilio.accountSid && config.twilio.authToken);
  const on = [
    { name: "The web chat", on: true, why: "always" },
    {
      name: "SMS",
      on: twilio && Boolean(config.twilio.smsFrom),
      why: "TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_SMS_FROM",
    },
    {
      name: "WhatsApp",
      on: twilio && Boolean(config.twilio.whatsappFrom),
      why: "the Twilio account and TWILIO_WHATSAPP_FROM, a sender Meta approved",
    },
    {
      name: "Slack",
      on: Boolean(config.slack.botToken && config.slack.signingSecret),
      why: "SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET, from the app in docs/channels.md",
    },
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Channels</h1>
        <p className="text-sm text-muted-foreground">
          The assistant on every channel, with one store of conversations. A
          sender is linked to a person only by a code from the web chat, and
          each reply shows the provider&apos;s word on it, or why it never left.
        </p>
      </div>
      <ul className="grid gap-1 text-sm">
        {on.map((channel) => (
          <li key={channel.name}>
            <span className="font-medium">{channel.name}</span>:{" "}
            {channel.on ? "on" : `off, until ${channel.why} are set`}
          </li>
        ))}
      </ul>
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the senders…</p>}
      >
        <Senders />
        <Replies />
      </Suspense>
    </>
  );
}

async function Senders() {
  const senders = await listSenders();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="senders">
      <h2 id="senders" className="text-lg font-semibold tracking-tight">
        Senders
      </h2>
      {senders.length === 0 ? (
        <p className="text-sm text-muted-foreground">No one has written yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Channel</TableHead>
              <TableHead>Sender</TableHead>
              <TableHead>Person</TableHead>
              <TableHead>Last wrote</TableHead>
              <TableHead>State</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {senders.map((sender) => {
              const open = sender.windowOpen;
              return (
                <TableRow key={`${sender.channel}:${sender.address}`}>
                  <TableCell>{CHANNEL_LABELS[sender.channel]}</TableCell>
                  <TableCell className="font-mono">{sender.address}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {sender.linkedAt ? sender.person : "not linked"}
                  </TableCell>
                  <TableCell>{at(sender.lastInboundAt)}</TableCell>
                  <TableCell>
                    {sender.optedOut
                      ? "sent STOP"
                      : sender.channel === "whatsapp"
                        ? open
                          ? "window open"
                          : "window closed: templates only"
                        : "can be answered"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

async function Replies() {
  const replies = await listOutbound();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="replies">
      <h2 id="replies" className="text-lg font-semibold tracking-tight">
        Replies
      </h2>
      {replies.length === 0 ? (
        <p className="text-sm text-muted-foreground">No replies yet.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>To</TableHead>
              <TableHead>Reply</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {replies.map((reply) => (
              <TableRow key={reply.id}>
                <TableCell>
                  {CHANNEL_LABELS[reply.channel]}{" "}
                  <span className="font-mono">{reply.address}</span>
                </TableCell>
                <TableCell className="max-w-80 truncate">
                  {reply.body}
                </TableCell>
                <TableCell>
                  {reply.status}
                  {reply.attempts > 1 ? `, ${reply.attempts} attempts` : ""}
                  {reply.error && (
                    <span className="block text-xs text-muted-foreground">
                      {reply.error}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

// For an agent, signed in, as it shows customers' numbers.
export default function GuardedChannelsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="agent" path="/admin/channels">
        <ChannelsPage />
      </Guarded>
    </Suspense>
  );
}
