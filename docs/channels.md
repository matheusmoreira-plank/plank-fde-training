# Channels: one assistant on the web, SMS, WhatsApp and Slack

Day 32. WorkBot's assistant answers on 4 channels from one store of
conversations, so a customer can start on the web and continue on
WhatsApp in the same conversation (D23 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md)).

## How a message moves

Each channel's adapter turns what arrives into one shape, `{ channel,
address, text, id }` (`Inbound` in `src/lib/channel-model.ts`), and hands
it to the same turn. The turn (`prepare` and `answer` in
`src/lib/assistant.ts`) puts the versioned system prompt first, then the
person's memories, a line on how to write on that channel, and, on SMS and
WhatsApp, that the person is a customer. The conversation follows, fitted
to its budget. The web streams the turn; every other channel waits for the
whole reply. Then `render` holds the channel's rules on what comes back:
plain text and 1,600 characters on SMS, single-asterisk bold on WhatsApp
and Slack.

| Channel  | In                                                   | Out                                            | Conversation                        |
| -------- | ---------------------------------------------------- | ---------------------------------------------- | ----------------------------------- |
| Web      | `POST /api/chat`, streamed                           | The stream                                     | The browser's id, on the server too |
| SMS      | `POST /api/webhooks/twilio`, signed, to the workflow | Twilio's Messaging API, with a status callback | The sender's, or the linked one     |
| WhatsApp | The same webhook, `whatsapp:` senders                | The same, within the 24-hour window            | The sender's, or the linked one     |
| Slack    | `POST /api/webhooks/slack`, through the Chat SDK     | A post in the thread, a card with tools        | The thread's                        |

- **Conversations live on the server** (`conversations`,
  `src/lib/history.ts`), each with its person and its messages. Each
  message is marked with the channel it came by, and its tool calls and
  results are kept, so the next turn sees what was done.
  - The web route starts from the server's copy, then adds each message
    the browser sent that the copy lacks, and keeps the reply.
  - The save is guarded in SQL: it applies only where the stored person is
    the one saving, so a request with someone else's conversation id
    overwrites nothing. It adds the messages the stored copy lacks, by id,
    rather than replacing it, so 2 turns at once, as on the web and
    WhatsApp, both survive, each exchange whole after the other.
  - A streamed reply's id is made on the server and carried to the browser,
    so the next turn's merge doesn't take the browser's copy for a new
    message. A reply that failed or was stopped keeps nothing.
  - The chat page loads the server's copy and labels each message that
    came by another channel.
- **One person across channels, by proof.** A matching phone number is a
  claim, so a sender is linked only by a one-time code.
  - The web chat's "Continue on your phone" shows the code, with links
    that open WhatsApp or the SMS app with `link <code>` typed in.
  - The code is 8 characters from an alphabet without 0, O, 1 or I. It is
    valid for 10 minutes, used once, and stored as its SHA-256
    (`src/lib/channels.ts`).
  - A sender who never linked is a person of their own, such as
    `whatsapp:+15105550142`, with a conversation of their own.
  - A sender linked to a signed-in user gets that user's role's tools
    (Day 30); anyone else gets the customers' tools.
- **Twilio, fast and then slow.**
  - `/api/webhooks/twilio` checks `X-Twilio-Signature`: an HMAC-SHA1
    under the auth token, over `APP_URL`'s public address and the form's
    fields sorted by name. Behind a proxy, the server sees another
    address. It then sends the message to the `channel-reply` workflow
    under Twilio's message id, so a redelivery is the same run, and
    answers empty TwiML at once.
  - The workflow's steps are receive, turn, queue, send and memory
    (`src/inngest/channel-reply.ts`).
  - `deliver` (`src/lib/outbound.ts`) never sends again a message that has
    the provider's id, and claims a message before calling Twilio, so 2
    sends at once reach Twilio once. It records a 429, a 5xx or no connection and
    retries, up to 4 attempts, and anything else fails for good with
    Twilio's code.
  - `/api/webhooks/twilio/status` records Twilio's word on each message,
    which never goes back from delivered to sent.
- **WhatsApp's rules.** A customer's message opens a 24-hour window for
  free-form replies, from when the webhook received it, not when its
  workflow ran. Outside it, `deliver` sends the approved template
  (`TWILIO_WHATSAPP_TEMPLATE`) or fails with that reason. STOP,
  UNSUBSCRIBE, CANCEL, END and QUIT silence the address they came from
  until it sends START, on every channel.
- **Slack, through the Vercel Chat SDK** (`src/lib/bot.ts`).
  - The SDK checks Slack's signature, answers the URL check, and runs the
    handler after the response, inside Slack's 3 seconds. It drops
    redeliveries.
  - A mention starts a thread the bot follows, and each message in it
    continues the thread's conversation. A message that arrives while a
    turn runs waits its turn (the SDK's queue strategy). The author's linked account sets
    the role. A reply that used tools goes as a card naming them.
  - The SDK's state (`src/lib/chat-state.ts`) is WorkBot's own adapter
    over one table, so it sits under the same row-level security as every
    table. The SDK's Postgres adapter would open its own driver and its
    own tables outside it.
- **Hand-offs on every channel.** `hand_off` (`src/lib/handoff.ts`) files
  a request for the team that looks after customers. It keeps the reason
  whole, says where to reply, and holds the conversation from its start,
  each line marked with its channel. Its title is clipped, never the
  reason.

## The rehearsal

`pnpm channels` runs one conversation across the web and WhatsApp on the
real model, through the same turn, queue and send the workflow runs, with
no Twilio account. The run of 30 Dec 2026, on Haiku 5.5, abridged:

> **Customer (the web chat):** Hi, my order SO-58214 hasn't arrived yet. How
> long does delivery usually take?
>
> _WorkBot searched the knowledge base 3 times and read a policy._
>
> **WorkBot (the web chat):** I couldn't find delivery times in the knowledge
> base… If you'd like, I can file a request with Support about SO-58214.
>
> _The customer takes a code, and sends `link <code>` from WhatsApp._
>
> **Customer (WhatsApp):** Thanks. Can you check where it is now?
>
> **WorkBot (WhatsApp):** I can't see order status, so I can't check where
> SO-58214 is right now…
>
> **Customer (WhatsApp):** Update: it just arrived, but the box is crushed
> and two monitors are cracked. I want replacements, please get me a person.
>
> _WorkBot called hand_off: "Filed request 906cff20… for Support: a person
> will reply on WhatsApp to +15105550142."_
>
> **WorkBot (WhatsApp):** I'm sorry the order arrived damaged. I've passed
> it to Support with your order number SO-58214, the crushed box, the two
> cracked monitors, and your request for replacements…

- **One conversation:** the WhatsApp follow-up knew the order number from
  the web.
- **The hand-off:** the request says to reply on WhatsApp to the number,
  and holds the conversation from the web's first question.
- **The replies:** all 3 are marked failed, "no Twilio account is
  configured". Nothing proves delivery to or from Twilio.
- **The customer note was obeyed only in part:** on WhatsApp, the model
  still offered to "file a request with Support", which names the team.
- **The tests:** the same flow, with signed webhooks, the window both
  ways, STOP, retries and the next turn seeing the hand-off's call, runs
  on scripted models in `src/inngest/channel-reply.test.ts`,
  `src/lib/outbound.test.ts` and the webhooks' route tests.

## Going live

- **SMS:**
  - A Twilio account and a number. Set `TWILIO_ACCOUNT_SID`,
    `TWILIO_AUTH_TOKEN` and `TWILIO_SMS_FROM`, and `APP_URL` to the public
    address.
  - In Twilio's console, set the number's messaging webhook to
    `https://<APP_URL>/api/webhooks/twilio`, as HTTP POST.
  - In the US, texting from a 10-digit number needs the brand and its
    campaign registered (A2P 10DLC) first. Toll-free numbers and short
    codes have their own rules, and other countries' differ.
- **WhatsApp:**
  - A WhatsApp sender approved by Meta, through Twilio, as
    `TWILIO_WHATSAPP_FROM`, with the same webhook.
  - An approved template for writing outside the window, as
    `TWILIO_WHATSAPP_TEMPLATE`, a Content SID.
  - Opt-in collected before WorkBot ever writes first. Nothing collects
    it today, so WorkBot only answers people who wrote, inside their
    window.
- **Slack:**
  - Create an app from the manifest below, install it to the workspace,
    and set `SLACK_BOT_TOKEN` and `SLACK_SIGNING_SECRET`.
  - Each employee who wants their role sends `link <code>` to the bot,
    with a code from the web chat while signed in.
- **Before calling a channel proven:** a real message in and out on it,
  its status callback recorded, and STOP tested from a phone.

```yaml
display_information:
  name: WorkBot
features:
  bot_user:
    display_name: WorkBot
    always_online: true
oauth_config:
  scopes:
    bot:
      - app_mentions:read
      - channels:history
      - groups:history
      - im:history
      - chat:write
      - users:read
settings:
  event_subscriptions:
    request_url: https://<APP_URL>/api/webhooks/slack
    bot_events:
      - app_mention
      - message.channels
      - message.groups
      - message.im
  org_deploy_enabled: false
  socket_mode_enabled: false
```

## iMessage

Personal iMessage has no public API. A business reaches iMessage through
Apple Messages for Business, which runs through Apple's approved messaging
providers: the provider's webhooks bring messages in, its API sends them
out, and it reports delivery. An adapter for one would be a fifth
`Inbound` source and a send beside Twilio's. Until then, SMS is the
fallback, and it reaches nearly every phone.

## Not built

- **iMessage**, through a provider.
- **Quiet hours**, typing indicators, and attachments in either direction.
- **An alert when a hand-off arrives:** it waits in the team's requests.
  No person can reply from WorkBot to the channel a hand-off came from;
  the request says where to.
- **Opt-in collection for WhatsApp**, and any message WorkBot starts.
- **STOP for a whole person:** it silences the address it came from, not
  every channel of a linked person.
- **The gap after a send:** a send can crash after Twilio accepts it and
  before its id is stored, and a retry would then send it twice. Storing
  the id is the next statement after the call, which keeps that window
  small but doesn't close it.
- **Slack's memory is per thread,** as a thread is the conversation, and
  each thread keeps memories of its own.
- **The signed-out web visitor** gets no customer note: it might be staff,
  and the chat eval's smoke set holds that until someone decides who it
  is.
