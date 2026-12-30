import { beforeEach, describe, expect, test, vi } from "vitest";
import { inngest } from "@/inngest/client";
import { recordDeadLetter } from "@/lib/dead-letters";
import { query } from "@/lib/db";
import { receive } from "@/lib/inbox";
import { sendBack } from "@/lib/send-back";

const send = vi.spyOn(inngest, "send");

beforeEach(async () => {
  await query("delete from dead_letters");
  await query("delete from inbox");
  send.mockReset();
  send.mockResolvedValue({ ids: ["e"] });
});

describe("sendBack", () => {
  test("sends a failed document's run back once, under a new event id, and makes it claimable", async () => {
    const [item] = await receive(
      [
        {
          name: "a.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        },
      ],
      "sender-1",
    );
    await query(
      `update inbox set status = 'failed', run_id = 'run-1', error = 'malformed' where id = $1`,
      [item.id],
    );
    const letter = await recordDeadLetter({
      source: "document-approval",
      owner: "sender-1",
      event: {
        name: "document/received",
        data: { id: item.id, sender: "sender-1" },
      },
      error: "malformed",
    });

    expect(await sendBack(letter.id, "Ana")).toMatchObject({ ok: true });
    expect(await sendBack(letter.id, "Ana")).toEqual({
      ok: false,
      error: "That letter was sent back already.",
    });

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      id: `received-${item.id}:back-${letter.id}`,
      data: { id: item.id, sender: "sender-1" },
    });
    const [row] = await query(`select status, run_id from inbox`);
    expect(row).toEqual({ status: "received", run_id: null });
  });

  test("sends back a document filed before its run failed, and refuses one no longer failed", async () => {
    const [item] = await receive(
      [
        {
          name: "b.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        },
      ],
      "sender-1",
    );
    const request = crypto.randomUUID();
    await query(
      `insert into requests (id, title, team, priority) values ($1, 'Pay', 'finance', 'normal')`,
      [request],
    );
    await query(
      `update inbox set status = 'failed', run_id = 'run-1', request_id = $2 where id = $1`,
      [item.id, request],
    );
    const event = {
      name: "document/received",
      data: { id: item.id, sender: "sender-1" },
    };
    const filed = await recordDeadLetter({
      source: "document-approval",
      owner: "sender-1",
      event,
      error: "notify failed",
    });

    expect(await sendBack(filed.id, "Ana")).toMatchObject({ ok: true });
    const [row] = await query(`select status, run_id, request_id from inbox`);
    expect(row).toEqual({
      status: "received",
      run_id: null,
      request_id: request,
    });

    // Sent back already and running: a second letter for it finds it not failed.
    const again = await recordDeadLetter({
      source: "document-approval",
      owner: "sender-1",
      event,
      error: "x",
    });
    expect(await sendBack(again.id, "Ana")).toEqual({
      ok: false,
      error: "That document isn't failed any more.",
    });
  });

  test("leaves the document failed when the engine can't take the send", async () => {
    const [item] = await receive(
      [
        {
          name: "c.pdf",
          mediaType: "application/pdf",
          bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]),
        },
      ],
      "sender-1",
    );
    await query(
      `update inbox set status = 'failed', error = 'malformed' where id = $1`,
      [item.id],
    );
    const letter = await recordDeadLetter({
      source: "document-approval",
      owner: "sender-1",
      event: {
        name: "document/received",
        data: { id: item.id, sender: "sender-1" },
      },
      error: "malformed",
    });
    send.mockRejectedValueOnce(new Error("fetch failed"));

    expect(await sendBack(letter.id, "Ana")).toEqual({
      ok: false,
      error: "fetch failed",
    });
    const [row] = await query(`select status, error from inbox`);
    expect(row).toEqual({ status: "failed", error: "malformed" });
  });

  test("gives the claim back when the send fails", async () => {
    const letter = await recordDeadLetter({
      source: "channel-reply",
      owner: "sms:+15105550142",
      event: {
        name: "channel/message.received",
        data: {
          channel: "sms",
          address: "+15105550142",
          text: "Hi",
          id: "SM1",
        },
      },
      error: "model down",
    });
    send.mockRejectedValueOnce(new Error("fetch failed"));

    expect(await sendBack(letter.id, "Ana")).toEqual({
      ok: false,
      error: "fetch failed",
    });
    expect(await sendBack(letter.id, "Ana")).toMatchObject({ ok: true });
  });
});
