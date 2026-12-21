import { generateText, type LanguageModel, Output } from "ai";
import { z } from "zod";
import {
  type CreateRequestResult,
  PRIORITIES,
  TEAMS,
} from "@/lib/request-model";
import { createRequest } from "@/lib/requests";

// Intake turns a message sent to WorkBot into a request in the queue, for a
// person to review. Its 2 steps never change, so it is a plain function, not
// an agent: a small model triages the message, then WorkBot creates the
// request.

// The field descriptions are where the routing rules live: the model reads
// them to fill each field, so changing who owns a topic is a one-line edit.
export const triageSchema = z.object({
  title: z
    .string()
    .describe(
      "The issue in under 120 characters: what is broken or needed, and where, such as 'Label printer in the Porto warehouse jams on every job'. No greeting, no names, no ticket numbers.",
    ),
  body: z
    .string()
    .describe(
      "The message in the sender's own words, without the greeting and the sign-off, in at most 2,000 characters. Keep every detail they gave, such as dates, places, amounts and error messages; for a longer message, keep the part about the issue word for word and shorten the rest.",
    ),
  team: z
    .enum(TEAMS)
    .describe(
      "The team that owns it. operations: buildings, offices, warehouses, facilities, equipment such as printers and scanners, deliveries, and vendors. finance: invoices, payments, refunds, budgets and expense claims. support: a customer's problem, complaint or ticket. people: hiring, onboarding, leave, payroll and benefits. it: laptops, phones, accounts, access, passwords, software and the network.",
    ),
  priority: z
    .enum(PRIORITIES)
    .describe(
      "urgent: a team's work has stopped with no way around it, or there is a security or safety risk. high: someone can't do their job properly, a workaround is slow or manual, or a deadline is within days. normal: most requests. low: a nice-to-have with no deadline. A workaround, even a slow one, makes it high at most.",
    ),
});
export type Triage = z.infer<typeof triageSchema>;

const TRIAGE_INSTRUCTIONS = `You triage a message sent to WorkBot, a company's operations assistant, into a work request for the team that owns it. Fill each field as its description says, from what the message says. Don't invent details the message doesn't give.`;

export async function triage(
  message: string,
  model: LanguageModel,
): Promise<Triage> {
  const { output } = await generateText({
    model,
    instructions: TRIAGE_INSTRUCTIONS,
    prompt: message,
    output: Output.object({ schema: triageSchema }),
    maxOutputTokens: 4_000,
    // Nothing is stored at OpenAI, as with the chat.
    providerOptions: { openai: { store: false } },
  });
  return output;
}

// Triages the message and files the request. The request schema checks what
// the model returned, so a title over 120 characters fails here, before it
// reaches the database.
// A request's details hold at most this many characters, and a long message
// is accepted, so a body the model kept too long is cut to fit.
const MAX_DETAILS = 2_000;

function fit(text: string, length: number): string {
  const trimmed = text.trim();
  return trimmed.length > length
    ? `${trimmed.slice(0, length - 1).trimEnd()}…`
    : trimmed;
}

export async function intake(
  message: string,
  model: LanguageModel,
): Promise<CreateRequestResult> {
  const triaged = await triage(message, model);
  return createRequest({
    title: triaged.title,
    details: fit(triaged.body, MAX_DETAILS),
    team: triaged.team,
    priority: triaged.priority,
  });
}
