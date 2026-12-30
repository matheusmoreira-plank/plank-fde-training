import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import * as prettier from "prettier";
import { entityFiles, pathsOf, tableStatement } from "@/lib/entity-generator";
import { type EntityDescription, entityDescription } from "@/lib/entity-model";

// What pnpm generate writes (cli/generate.ts), each file from its
// description, never edited by hand. Every one starts with MARK, so the
// generator finds and removes a file no description asks for.
export const MARK = "// Written by pnpm generate from ";

export type GeneratedFile = { file: string; text: string };

const header = (from: string) => `${MARK}${from}: don't edit it.\n`;

// An identifier for a file's name, as kebab-case reads in camelCase.
const camel = (name: string) =>
  name.replace(/-([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

// The index of content/customers/: each customer's file by its id, so a
// new tenant needs its file and no code (src/lib/customer.ts).
async function customersIndex(root: string): Promise<GeneratedFile> {
  const ids = (await readdir(path.join(root, "content", "customers")))
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .sort();
  const imports = ids
    .map(
      (id) =>
        `import ${camel(id)} from "../../../content/customers/${id}.json";`,
    )
    .join("\n");
  const entries = ids.map((id) => `  "${id}": ${camel(id)},`).join("\n");
  return {
    file: "src/lib/generated/customers.ts",
    text: `${header("content/customers/")}${imports}\n\nexport const CUSTOMER_FILES: Readonly<Record<string, unknown>> = {\n${entries}\n};\n`,
  };
}

// The rule files as text: the product's (content/rules.rules) and each
// customer's beside its file, read in the language (src/lib/rule-language.ts)
// wherever WorkBot runs, with no file read at run time.
async function ruleTexts(root: string): Promise<GeneratedFile> {
  const folder = path.join(root, "content", "customers");
  const ids = (await readdir(folder))
    .filter((name) => name.endsWith(".rules"))
    .map((name) => name.slice(0, -".rules".length))
    .sort();
  const product = await readFile(
    path.join(root, "content", "rules.rules"),
    "utf8",
  );
  const entries = await Promise.all(
    ids.map(
      async (id) =>
        `  "${id}": ${JSON.stringify(await readFile(path.join(folder, `${id}.rules`), "utf8"))},`,
    ),
  );
  return {
    file: "src/lib/generated/rules.ts",
    text: `${header("content/rules.rules and content/customers/*.rules")}export const PRODUCT_RULES = ${JSON.stringify(product)};\n\nexport const CUSTOMER_RULES: Readonly<Record<string, string>> = {\n${entries.join("\n")}\n};\n`,
  };
}

// The entities described in content/entities/, each parsed, or a throw
// naming the file and the field.
async function entities(
  root: string,
): Promise<{ from: string; entity: EntityDescription }[]> {
  const folder = path.join(root, "content", "entities");
  const names = (await readdir(folder).catch(() => []))
    .filter((name) => name.endsWith(".json"))
    .sort();
  return Promise.all(
    names.map(async (name) => {
      const from = `content/entities/${name}`;
      const parsed = entityDescription.safeParse(
        JSON.parse(await readFile(path.join(folder, name), "utf8")),
      );
      if (!parsed.success) {
        throw new Error(
          `${from} doesn't parse:\n${parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("\n")}`,
        );
      }
      return { from, entity: parsed.data };
    }),
  );
}

// Each entity's files, the index of their tables, which src/lib/schema.ts
// runs last and which imports nothing, and the index of their employee
// pages, for the admin's navigation.
async function entityOutputs(root: string): Promise<GeneratedFile[]> {
  const described = await entities(root);
  const files = described.flatMap(({ from, entity }) =>
    entityFiles(entity).map(({ file, text }) => ({
      file,
      text: `${header(from)}${text}`,
    })),
  );
  const tables = described
    .flatMap(({ entity }) => tableStatement(entity))
    .map((statement) => `  \`${statement}\`,`)
    .join("\n");
  const pages = described
    .filter(({ entity }) => entity.access === "employee")
    .map(
      ({ entity }) =>
        `  { href: "${pathsOf(entity).page}", label: ${JSON.stringify(entity.label)} },`,
    )
    .join("\n");
  return [
    ...files,
    {
      file: "src/lib/generated/tables.ts",
      text: `${header("content/entities/")}export const ENTITY_TABLES: readonly string[] = [\n${tables}\n];\n`,
    },
    {
      file: "src/lib/generated/pages.ts",
      text: `${header("content/entities/")}export const ENTITY_PAGES: readonly { href: string; label: string }[] = [\n${pages}\n];\n`,
    },
  ];
}

// Every file pnpm generate writes, from the app's folder.
export async function generatedFiles(root: string): Promise<GeneratedFile[]> {
  return [
    await customersIndex(root),
    await ruleTexts(root),
    ...(await entityOutputs(root)),
  ];
}

async function formatted(
  root: string,
  file: string,
  text: string,
): Promise<string> {
  const options = (await prettier.resolveConfig(path.join(root, file))) ?? {};
  return prettier.format(text, { ...options, filepath: file });
}

// The generated files on disk: those under each generated folder that
// carry the mark.
async function onDisk(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string) => {
    const entries = await readdir(path.join(root, folder), {
      withFileTypes: true,
    }).catch(() => []);
    for (const entry of entries) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if ((await readFile(path.join(root, file), "utf8")).startsWith(MARK))
        found.push(file);
    }
  };
  for (const folder of ["src"]) await walk(folder);
  return found;
}

// Writes every generated file, formatted with the repository's Prettier,
// and removes those no description asks for; with check, writes nothing and
// gives each difference instead. root is the app's folder.
export async function generate(
  root: string,
  { check = false }: { check?: boolean } = {},
): Promise<string[]> {
  const wanted = new Map<string, string>();
  for (const { file, text } of await generatedFiles(root)) {
    // 2 descriptions that ask for one file, such as one entity's plural
    // another's, are refused, not one over the other.
    if (wanted.has(file)) throw new Error(`2 descriptions ask for ${file}.`);
    wanted.set(file, await formatted(root, file, text));
  }
  // A hand-written file in a generated one's place, as an entity named
  // requests would take, is refused before anything is written.
  for (const file of wanted.keys()) {
    const current = await readFile(path.join(root, file), "utf8").catch(
      () => undefined,
    );
    if (current !== undefined && !current.startsWith(MARK)) {
      throw new Error(
        `${file} is hand-written, and a description asks to generate it: rename the entity.`,
      );
    }
  }
  const problems: string[] = [];
  for (const [file, text] of wanted) {
    const current = await readFile(path.join(root, file), "utf8").catch(
      () => undefined,
    );
    if (current === text) continue;
    if (check) {
      problems.push(
        current === undefined
          ? `${file} is missing`
          : `${file} differs from its description`,
      );
    } else {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
      console.log(`wrote ${file}`);
    }
  }
  for (const file of await onDisk(root)) {
    if (wanted.has(file)) continue;
    if (check)
      problems.push(`${file} is generated, and no description asks for it`);
    else {
      await rm(path.join(root, file));
      console.log(`removed ${file}`);
    }
  }
  return problems;
}
