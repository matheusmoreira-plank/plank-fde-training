import { beforeEach, describe, expect, test } from "vitest";
import { query } from "@/lib/db";
import { listNotes, saveNote } from "@/lib/notes";

beforeEach(async () => {
  await query("delete from notes");
});

describe("notes", () => {
  test("saves a note and lists the newest first", async () => {
    const first = await saveNote({ body: "  Order more chairs  " });
    const second = await saveNote({
      title: "Laptop",
      body: "Ask IT about the cracked screen.",
    });

    expect(first).toMatchObject({ title: "", body: "Order more chairs" });
    expect(first.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect((await listNotes()).map((saved) => saved.id)).toEqual([
      second.id,
      first.id,
    ]);
  });

  test("refuses an empty note", async () => {
    await expect(saveNote({ body: "   " })).rejects.toThrow(
      "A note needs text.",
    );
    expect(await listNotes()).toEqual([]);
  });

  test("the database refuses a body over 4,000 characters", async () => {
    await expect(
      query("insert into notes (body) values ($1)", ["x".repeat(4_001)]),
    ).rejects.toThrow();
  });
});
