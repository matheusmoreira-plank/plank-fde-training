import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { getRecording, listRecordings, saveRecording } from "@/lib/recordings";
import { createRequest } from "@/lib/requests";

async function filed() {
  const result = await createRequest({
    title: "Badge reader",
    team: "operations",
  });
  if (!result.ok) throw new Error("The request was not filed.");
  return result.request;
}

const scenes = [
  { at: 0, text: "A badge reader at a door." },
  { at: 2, text: "Its screen reads CARD REJECTED." },
];

beforeEach(async () => {
  await query("delete from requests");
});

describe("recordings", () => {
  test("saves a recording, and lists a request's recordings oldest first", async () => {
    const request = await filed();
    const other = await filed();
    const first = await saveRecording({
      requestId: request.id,
      name: "door.mp4",
      seconds: 4.5,
      scenes,
      summary: "0:00-0:04: A badge reader rejects a card.",
    });
    const second = await saveRecording({
      requestId: request.id,
      name: "door-2.webm",
      seconds: 12,
      scenes: [],
      summary: "",
    });
    await saveRecording({
      requestId: other.id,
      name: "other.mp4",
      seconds: 1,
      scenes: [],
      summary: "",
    });

    expect(await listRecordings(request.id)).toEqual([first, second]);
    expect(first).toMatchObject({
      requestId: request.id,
      name: "door.mp4",
      seconds: 4.5,
      scenes,
      summary: "0:00-0:04: A badge reader rejects a card.",
    });
    expect(await getRecording(first.id)).toEqual(first);
    // Stored as a JSON array, not a string holding one.
    expect(
      await query(
        "select jsonb_typeof(scenes) as type from recordings where id = $1",
        [first.id],
      ),
    ).toEqual([{ type: "array" }]);
  });

  test("has none for an id that isn't a recording's or a request's", async () => {
    expect(await getRecording("not-an-id")).toBeUndefined();
    expect(await getRecording(crypto.randomUUID())).toBeUndefined();
    expect(await listRecordings("not-an-id")).toEqual([]);
  });

  test("deletes a request's recordings with the request", async () => {
    const request = await filed();
    const saved = await saveRecording({
      requestId: request.id,
      name: "door.mp4",
      seconds: 4,
      scenes,
      summary: "",
    });

    await query("delete from requests where id = $1", [request.id]);

    expect(await getRecording(saved.id)).toBeUndefined();
  });
});
