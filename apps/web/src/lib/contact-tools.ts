import { z } from "zod";
import { findContacts } from "@/lib/contacts";
import { githubEnabled, githubRepository } from "@/lib/github";
import { phonesIn } from "@/lib/rules";
import { tool } from "@/lib/tool";
import { sourceOf, WORKBOT } from "@/lib/unified";

// find_contact: the people and companies WorkBot can reach, from its own
// copy, the documents' senders and the people on the tickets
// (src/lib/contacts.ts). It reads the configured repository's people, as
// find_ticket reads its issues, read at each call, so people left from a
// repository configured before aren't found, and none while the ticketing
// system is off, a token and a repository being both needed for it.
export const findContact = tool({
  name: "find_contact",
  access: "viewer",
  description:
    "Finds the people and companies WorkBot knows, the senders of the documents filed as requests and the people on the tickets, whose name, email, phone or company holds every word given, and returns up to 10, each with the email, phone and company known. Call it to find who sent a document, or how to reach a vendor or a person on a ticket; a phone can be given in any form. It reads WorkBot's own records, not an address book, so someone WorkBot has never seen isn't there.",
  input: z.object({
    words: z
      .string()
      .trim()
      .min(1)
      // As long as a contact's key may be, so any address WorkBot keeps,
      // up to 254 characters, can be searched whole.
      .max(300)
      .describe("The words to find, such as a name, an email or a phone"),
  }),
  async run({ words }) {
    const repository = githubEnabled() ? githubRepository() : undefined;
    const sources = repository ? [WORKBOT, sourceOf(repository)] : [WORKBOT];
    // A phone in the question is matched whole, by its digits, as the
    // phone rule stores it and as it was stored before; the rest are words.
    const { phones, typed, spans, rest } = phonesIn(words);
    const contacts = await findContacts(rest, {
      sources,
      phones: phones.map((phone, index) => ({
        phone,
        typed: typed[index] ?? phone,
        span: spans[index],
      })),
    });
    if (contacts.length === 0) {
      return `No contact holds every word of "${words}".`;
    }
    return contacts
      .map((entry) =>
        [
          entry.name,
          entry.email && `<${entry.email}>`,
          entry.phone && `phone ${entry.phone}`,
          entry.company &&
            entry.company !== entry.name &&
            `at ${entry.company}`,
        ]
          .filter(Boolean)
          .join(", "),
      )
      .join("\n");
  },
});
