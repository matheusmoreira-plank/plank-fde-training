import { beforeEach, describe, expect, test } from "vitest";
import { letterFor } from "@/inngest/document-approval";
import { listDeadLetters, recordDeadLetter } from "@/lib/dead-letters";
import { query } from "@/lib/db";
import { listInbox, receive } from "@/lib/inbox";

beforeEach(async () => {
  await query("delete from dead_letters");
  await query("delete from inbox");
});

describe("a document that was never filed", () => {
  test("its dead letter names the document and its sender, read from the event as the failure handler stores it", async () => {
    const [mailbox] = await query(
      `insert into users (name, role, kind)
       values ('Supplier mailbox', 'agent', 'service') returning id`,
    );
    const sender = String(mailbox.id);
    const [item] = await receive(
      [
        {
          name: "Alder Supplies INV-4417.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        },
      ],
      sender,
    );

    // The event the run received, and the letter its failure handler keeps.
    await recordDeadLetter(
      letterFor(
        { name: "document/received", data: { id: item.id, sender } },
        new Error("The PDF specified was not valid."),
      ),
    );

    const { outstanding } = await listDeadLetters();
    expect(outstanding).toHaveLength(1);
    expect(outstanding[0]).toMatchObject({
      source: "document-approval",
      document: "Alder Supplies INV-4417.pdf",
      owner: sender,
      ownerName: "Supplier mailbox",
    });
    // The inbox names the sender too.
    const [row] = await listInbox();
    expect(row.uploaderName).toBe("Supplier mailbox");
  });

  test("a document uploaded on the inbox names the signed-in user, not the browser's visitor", async () => {
    const [person] = await query(
      `insert into users (name, role, kind)
       values ('Ana Reviewer', 'agent', 'person') returning id`,
    );
    await receive(
      [
        {
          name: "scan.png",
          mediaType: "image/png",
          bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        },
      ],
      "visitor-7f3a",
      undefined,
      String(person.id),
    );

    const [row] = await listInbox();
    expect(row).toMatchObject({
      uploader: "visitor-7f3a",
      uploaderName: "Ana Reviewer",
    });
  });

  test("a letter that isn't a document's, or whose owner is no user, names neither", async () => {
    await recordDeadLetter({
      source: "channel-reply",
      owner: "+14155550132",
      event: { name: "channel/message.received", data: { id: "m-1" } },
      error: "Twilio answered 500.",
    });

    const { outstanding } = await listDeadLetters();
    expect(outstanding[0]).toMatchObject({
      document: null,
      ownerName: null,
      owner: "+14155550132",
    });
  });
});
