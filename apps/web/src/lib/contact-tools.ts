import { z } from "zod";
import { findContacts } from "@/lib/contacts";
import { githubEnabled, githubRepository } from "@/lib/github";
import { phonesInE164 } from "@/lib/rules";
import { MAX_TERMS } from "@/lib/tickets";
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
    // A phone in the question in the form the contacts store it, and as
    // typed, for a contact stored before the phone rule that no mapping has
    // written again: both, each contact once, by name, up to 10.
    const normal = phonesInE164(words);
    // A phone typed digit by digit is a word a digit as typed, past what a
    // search takes: its E.164 form alone is searched then.
    const typed =
      normal !== words &&
      words.split(/\s+/).filter(Boolean).length <= MAX_TERMS;
    const found = [
      ...(await findContacts(normal, { sources })),
      ...(typed ? await findContacts(words, { sources }) : []),
    ];
    const contacts = [
      ...new Map(found.map((entry) => [entry.id, entry])).values(),
    ]
      .sort(
        (a, b) =>
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()) ||
          (a.id < b.id ? -1 : 1),
      )
      .slice(0, 10);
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
