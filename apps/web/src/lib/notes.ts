import { z } from "zod";
import { query } from "@/lib/db";

// Notes WorkBot keeps when someone asks it to remember something. The
// curriculum's save_note writes a JSON file, but WorkBot already has a
// database, so the notes go there.

export const noteInput = z.object({
  title: z.string().trim().max(200).default(""),
  body: z.string().trim().min(1, "A note needs text.").max(4_000),
});

export const note = z.object({
  id: z.coerce.number().int(),
  title: z.string(),
  body: z.string(),
  createdAt: z.iso.datetime(),
});

export type Note = z.infer<typeof note>;

const COLUMNS = `id, title, body,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"`;

export async function saveNote(
  input: z.input<typeof noteInput>,
): Promise<Note> {
  const { title, body } = noteInput.parse(input);
  const [row] = await query(
    `insert into notes (title, body) values ($1, $2) returning ${COLUMNS}`,
    [title, body],
  );
  return note.parse(row);
}

export async function listNotes(): Promise<Note[]> {
  const rows = await query(`select ${COLUMNS} from notes order by id desc`);
  return rows.map((row) => note.parse(row));
}
