import type { EntityDescription, EntityField } from "@/lib/entity-model";

// Turns an entity's description (src/lib/entity-model.ts) into its files, as
// template strings shaped like the hand-written ones: the table statement,
// the module with its Zod schemas and queries, the API route with its
// contract and test, and the admin page with its form and action. An
// employee's entity lives under /admin and /api/admin, a customer's at the
// root. pnpm generate formats them and writes them; nothing here is edited
// by hand.

export type EntityFile = { file: string; text: string };

const pascal = (name: string) => name[0].toUpperCase() + name.slice(1);
const sql = (value: string) => `'${value.replace(/'/g, "''")}'`;
const lower = (label: string) => label[0].toLowerCase() + label.slice(1);

// Where an entity's routes go, by who works on it.
export function pathsOf(entity: EntityDescription) {
  const admin = entity.access === "employee";
  return {
    page: `${admin ? "/admin" : ""}/${entity.plural}`,
    api: `${admin ? "/api/admin" : "/api"}/${entity.plural}`,
  };
}

// The table, by the generator's columns and each field's own, then a
// column per field for a table made before the field was.
export function tableStatement(entity: EntityDescription): string[] {
  const columns = entity.fields.map((field) => {
    const type = {
      text: "text",
      choice: "text",
      number: "double precision",
      boolean: "boolean",
    }[field.type];
    const parts = [`"${field.name}" ${type}`];
    if (field.required || field.default !== undefined) parts.push("not null");
    if (field.default !== undefined) {
      parts.push(
        `default ${typeof field.default === "string" ? sql(field.default) : String(field.default)}`,
      );
    }
    if (field.type === "choice") {
      parts.push(
        `check ("${field.name}" in (${(field.options ?? []).map(sql).join(", ")}))`,
      );
    }
    if (field.max !== undefined) {
      parts.push(`check (length("${field.name}") <= ${field.max})`);
    }
    return `    ${parts.join(" ")},`;
  });
  // A field added to the description reaches a table made before it, as a
  // column that may be empty: the form and the API check it is given.
  const added = entity.fields.map((field) => {
    const type = {
      text: "text",
      choice: "text",
      number: "double precision",
      boolean: "boolean",
    }[field.type];
    const fallback =
      field.default === undefined
        ? ""
        : ` default ${typeof field.default === "string" ? sql(field.default) : String(field.default)}`;
    return `alter table ${entity.plural} add column if not exists "${field.name}" ${type}${fallback}`;
  });
  const create = [
    `create table if not exists ${entity.plural} (`,
    "    id uuid primary key default gen_random_uuid(),",
    "    seq bigint generated always as identity,",
    ...columns,
    "    created_at timestamptz not null default now()",
    "  )",
  ].join("\n");
  return [create, ...added];
}

// A field's input schema, as the form and the API send it.
function inputSchema(field: EntityField): string {
  const label = lower(field.label);
  let schema = {
    text: `z.string().trim()${field.required ? `.min(1, "Enter the ${label}.")` : ""}${field.max ? `.max(${field.max}, "Keep the ${label} to ${field.max} characters or fewer.")` : ""}`,
    number: `z.number({ error: "Give the ${label} as a number." })`,
    boolean: "z.boolean()",
    choice: `z.enum([${(field.options ?? []).map((option) => JSON.stringify(option)).join(", ")}], { error: "Pick the ${label}." })`,
  }[field.type];
  if (field.default !== undefined) {
    schema += `.default(${JSON.stringify(field.default)})`;
  } else if (!field.required) {
    schema += ".optional()";
  }
  return schema;
}

// A field's stored value, as the row reads.
function rowSchema(field: EntityField): string {
  const base = {
    text: "z.string()",
    number: "z.number()",
    boolean: "z.boolean()",
    choice: `z.enum([${(field.options ?? []).map((option) => JSON.stringify(option)).join(", ")}])`,
  }[field.type];
  return field.required || field.default !== undefined
    ? base
    : `${base}.nullable()`;
}

// A value of the field that passes its schema, for the generated test.
function sample(field: EntityField): unknown {
  return {
    text: `A ${lower(field.label)}`.slice(0, field.max ?? 120),
    number: 1,
    boolean: true,
    choice: field.options?.[0],
  }[field.type];
}

function moduleFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const Plural = pascal(entity.plural);
  const names = entity.fields.map((field) => `"${field.name}"`);
  return `import { z } from "zod";
import { query } from "@/lib/db";

// ${entity.label}, as pnpm generate wrote them from content/entities/${entity.name}.json.

export const ${entity.name}Input = z.object({
${entity.fields.map((field) => `  ${field.name}: ${inputSchema(field)},`).join("\n")}
});
export type ${Name}Input = z.input<typeof ${entity.name}Input>;

export const ${entity.name} = z.object({
  id: z.uuid(),
${entity.fields.map((field) => `  ${field.name}: ${rowSchema(field)},`).join("\n")}
  createdAt: z.iso.datetime(),
});
export type ${Name} = z.infer<typeof ${entity.name}>;

const COLUMNS = \`id, ${names.join(", ")}, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "createdAt"\`;

export type Create${Name}Result =
  | { ok: true; ${entity.name}: ${Name} }
  | { ok: false; errors: Record<string, string[]> };

// Creates one from what the form or the API sent, or gives the field errors.
export async function create${Name}(input: unknown): Promise<Create${Name}Result> {
  const parsed = ${entity.name}Input.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: z.flattenError(parsed.error).fieldErrors };
  }
  const given = parsed.data;
  const [row] = await query(
    \`insert into ${entity.plural} (${names.join(", ")}) values (${entity.fields.map((_, index) => `$${index + 1}`).join(", ")}) returning \${COLUMNS}\`,
    [${entity.fields.map((field) => `given.${field.name} ?? null`).join(", ")}],
  );
  return { ok: true, ${entity.name}: ${entity.name}.parse(row) };
}

// The latest, newest first.
export async function list${Plural}(limit = 200): Promise<${Name}[]> {
  const rows = await query(
    \`select \${COLUMNS} from ${entity.plural} order by seq desc limit $1\`,
    [limit],
  );
  return rows.map((row) => ${entity.name}.parse(row));
}
`;
}

function typesFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const Plural = pascal(entity.plural);
  return `import { z } from "zod";
import { ${entity.name}, ${entity.name}Input } from "@/lib/generated/${entity.plural}";

// The contract of ${pathsOf(entity).api}, from content/entities/${entity.name}.json.

export const create${Name}Body = ${entity.name}Input;
export const list${Plural}Response = z.object({ ${entity.plural}: z.array(${entity.name}) });
export const create${Name}Response = z.object({ ${entity.name} });
export const errorResponse = z.object({
  error: z.string(),
  errors: z.record(z.string(), z.array(z.string())),
});
`;
}

function routeFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const Plural = pascal(entity.plural);
  const reader = entity.access === "employee" ? "viewer" : "public";
  const writer = entity.access === "employee" ? "agent" : "public";
  return `import { connection } from "next/server";
import { authorized } from "@/lib/auth";
import { create${Name}, list${Plural} } from "@/lib/generated/${entity.plural}";
import { create${Name}Response, errorResponse, list${Plural}Response } from "./types";

export async function GET(request: Request) {
  await connection();
  const caller = await authorized(request, "${reader}");
  if (caller instanceof Response) return caller;
  const ${entity.plural} = await list${Plural}();
  return Response.json(list${Plural}Response.parse({ ${entity.plural} }));
}

export async function POST(request: Request) {
  const caller = await authorized(request, "${writer}");
  if (caller instanceof Response) return caller;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      errorResponse.parse({ error: "Body is not JSON", errors: {} }),
      { status: 400 },
    );
  }
  const result = await create${Name}(body);
  if (!result.ok) {
    return Response.json(
      errorResponse.parse({ error: "Invalid ${entity.name}", errors: result.errors }),
      { status: 400 },
    );
  }
  return Response.json(create${Name}Response.parse({ ${entity.name}: result.${entity.name} }), {
    status: 201,
  });
}
`;
}

function testFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const Plural = pascal(entity.plural);
  const required = entity.fields.filter((field) => field.required);
  const body = Object.fromEntries(
    required.map((field) => [field.name, sample(field)]),
  );
  const [first] = required;
  const without = Object.fromEntries(
    Object.entries(body).filter(([key]) => key !== first.name),
  );
  return `import { beforeAll, describe, expect, test, vi } from "vitest";
import { bearer } from "@/lib/fixtures/auth";
import { GET, POST } from "./route";
import { create${Name}Response, errorResponse, list${Plural}Response } from "./types";

// connection() needs a Next.js request scope, which a unit test doesn't have.
vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));

let headers: Record<string, string> = {};
beforeAll(async () => {
  headers = await bearer("agent");
});

const post = (body: unknown, as = headers) =>
  POST(
    new Request("http://localhost${pathsOf(entity).api}", {
      method: "POST",
      headers: as,
      body: JSON.stringify(body),
    }),
  );

describe("${pathsOf(entity).api}", () => {
  test("POST creates one from its required fields, and GET lists it", async () => {
    const response = await post(${JSON.stringify(body)});

    expect(response.status).toBe(201);
    const { ${entity.name} } = create${Name}Response.parse(await response.json());
    const listed = list${Plural}Response.parse(
      await (await GET(new Request("http://localhost", { headers }))).json(),
    );
    expect(listed.${entity.plural}.map((entry) => entry.id)).toContain(${entity.name}.id);
  });

  test("POST refuses one without its ${lower(first.label)}, naming the field", async () => {
    const response = await post(${JSON.stringify(without)});

    expect(response.status).toBe(400);
    expect(errorResponse.parse(await response.json()).errors).toHaveProperty("${first.name}");
  });

  test("POST refuses a caller with no key, and one whose role is too low", async () => {
    expect((await post(${JSON.stringify(body)}, {})).status).toBe(401);
    expect((await post(${JSON.stringify(body)}, await bearer("viewer"))).status).toBe(403);
  });
});
`;
}

function inputOf(field: EntityField): string {
  const id = `${field.name}`;
  const required = field.required ? " required" : "";
  const value =
    field.default !== undefined && field.type !== "boolean"
      ? ` defaultValue={${JSON.stringify(field.default)}}`
      : "";
  const control = {
    text: field.multiline
      ? `<Textarea id="${id}" name="${field.name}"${required}${field.max ? ` maxLength={${field.max}}` : ""}${value} />`
      : `<Input id="${id}" name="${field.name}"${required}${field.max ? ` maxLength={${field.max}}` : ""}${value} />`,
    number: `<Input id="${id}" name="${field.name}" type="number" step="any"${required}${value} />`,
    boolean: `<input id="${id}" name="${field.name}" type="checkbox" className="size-4 accent-primary"${field.default === true ? " defaultChecked" : ""} />`,
    choice: `<NativeSelect id="${id}" name="${field.name}"${required}${value}>
            ${(field.options ?? []).map((option) => `<NativeSelectOption value="${option}">${pascal(option)}</NativeSelectOption>`).join("\n            ")}
          </NativeSelect>`,
  }[field.type];
  return `        <div className="flex flex-col gap-1.5">
          <Label htmlFor="${id}">${field.label}</Label>
          ${control}
        </div>`;
}

function pageFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const Plural = pascal(entity.plural);
  const uses = new Set(
    entity.fields.map((field) =>
      field.type === "text" && field.multiline ? "textarea" : field.type,
    ),
  );
  const imports = [
    `import type { Metadata } from "next";`,
    `import { Suspense } from "react";`,
    `import { Button } from "@/components/atoms/button";`,
    uses.has("text") || uses.has("number")
      ? `import { Input } from "@/components/atoms/input";`
      : "",
    `import { Label } from "@/components/atoms/label";`,
    uses.has("choice")
      ? `import { NativeSelect, NativeSelectOption } from "@/components/atoms/native-select";`
      : "",
    `import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/atoms/table";`,
    uses.has("textarea")
      ? `import { Textarea } from "@/components/atoms/textarea";`
      : "",
    `import { list${Plural} } from "@/lib/generated/${entity.plural}";`,
    `import { Guarded } from "@/lib/guard";`,
    `import { add${Name} } from "./actions";`,
  ].filter(Boolean);
  const cell = (field: EntityField) =>
    field.type === "boolean"
      ? `{${entity.name}.${field.name} ? "Yes" : "No"}`
      : `{${entity.name}.${field.name} ?? "–"}`;
  return `${imports.join("\n")}

export const metadata: Metadata = { title: "${entity.label}" };

function ${Plural}Page() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">${entity.label}</h1>
        <p className="text-sm text-muted-foreground">
          Generated by pnpm generate from content/entities/${entity.name}.json.
        </p>
      </div>
      <form action={add${Name}} className="grid gap-4 rounded-xl border p-4 sm:grid-cols-2">
${entity.fields.map(inputOf).join("\n")}
        <div className="sm:col-span-2">
          <Button type="submit">Add</Button>
        </div>
      </form>
      {/* The rows change with each add, so they render at request time. */}
      <Suspense fallback={<p className="text-muted-foreground">Loading…</p>}>
        <Rows />
      </Suspense>
    </>
  );
}

async function Rows() {
  const ${entity.plural} = await list${Plural}();
  if (${entity.plural}.length === 0) {
    return <p className="text-sm text-muted-foreground">None yet.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
${entity.fields.map((field) => `          <TableHead>${field.label}</TableHead>`).join("\n")}
        </TableRow>
      </TableHeader>
      <TableBody>
        {${entity.plural}.map((${entity.name}) => (
          <TableRow key={${entity.name}.id}>
${entity.fields.map((field) => `            <TableCell>${cell(field)}</TableCell>`).join("\n")}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// Only for a ${entity.access === "employee" ? "viewer" : "public"} or above, signed in (src/lib/guard.tsx).
export default function Guarded${Plural}Page() {
  return (
    <Suspense fallback={<p className="text-sm text-muted-foreground">Checking who is signed in…</p>}>
      <Guarded role="${entity.access === "employee" ? "viewer" : "public"}" path="${pathsOf(entity).page}">
        <${Plural}Page />
      </Guarded>
    </Suspense>
  );
}
`;
}

function actionsFile(entity: EntityDescription): string {
  const Name = pascal(entity.name);
  const read = entity.fields.map((field) => {
    if (field.type === "boolean") {
      return `    ${field.name}: formData.has("${field.name}"),`;
    }
    const value = `text("${field.name}")`;
    return `    ${field.name}: ${field.type === "number" ? `${value} === undefined ? undefined : Number(${value})` : value},`;
  });
  return `"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { create${Name} } from "@/lib/generated/${entity.plural}";

// Adds one from the form. A field left empty isn't sent, so its default
// applies; the API refuses what the form can't, and names the field.
export async function add${Name}(formData: FormData): Promise<void> {
  await requireUser("${entity.access === "employee" ? "agent" : "public"}");
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
  };
  const result = await create${Name}({
${read.join("\n")}
  });
  if (!result.ok) {
    throw new Error(Object.values(result.errors).flat().join(" "));
  }
  revalidatePath("${pathsOf(entity).page}");
}
`;
}

// Every file an entity's description asks for, by its path in the app.
export function entityFiles(entity: EntityDescription): EntityFile[] {
  const { page, api } = pathsOf(entity);
  return [
    { file: `src/lib/generated/${entity.plural}.ts`, text: moduleFile(entity) },
    { file: `src/app${api}/types.ts`, text: typesFile(entity) },
    { file: `src/app${api}/route.ts`, text: routeFile(entity) },
    { file: `src/app${api}/route.test.ts`, text: testFile(entity) },
    { file: `src/app${page}/page.tsx`, text: pageFile(entity) },
    { file: `src/app${page}/actions.ts`, text: actionsFile(entity) },
  ];
}
