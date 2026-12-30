import { z } from "zod";

// A kind of record described in a few lines (content/entities/*.json),
// from which pnpm generate writes its table, module, API route, page and
// test (src/lib/entity-generator.ts). The description stays declarative:
// what the irregular parts need lives in the generator, and the schema
// refuses what the generator can't write.

const name = z
  .string()
  .regex(/^[a-z][a-z0-9]*$/, "A name is lowercase letters and digits.");

const field = z
  .strictObject({
    name,
    label: z
      .string()
      .regex(
        /^[^"'`\\{}<>$]+$/,
        "A label holds no quote, backslash, brace, angle bracket or $.",
      ),
    type: z.enum(["text", "number", "boolean", "choice"]),
    required: z.boolean().default(false),
    // The longest text, in characters.
    max: z.number().int().positive().optional(),
    // A text shown in a box of several lines.
    multiline: z.boolean().optional(),
    // A choice's values, in the order the form lists them.
    options: z.array(name).min(1).optional(),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .superRefine((entry, context) => {
    const issue = (message: string) =>
      context.addIssue({
        code: "custom",
        message: `${entry.name}: ${message}`,
      });
    if ((entry.type === "choice") !== (entry.options !== undefined)) {
      issue("a choice has options, and only a choice does.");
    }
    if (entry.max !== undefined && entry.type !== "text") {
      issue("only a text has a max.");
    }
    if (entry.multiline && entry.type !== "text") {
      issue("only a text is multiline.");
    }
    if (entry.required && entry.default !== undefined) {
      issue("a required field has no default: the form must give it.");
    }
    if (entry.default !== undefined) {
      const kind = {
        text: "string",
        choice: "string",
        number: "number",
        boolean: "boolean",
      }[entry.type];
      if (typeof entry.default !== kind) {
        issue(`its default isn't a ${entry.type}.`);
      } else if (
        entry.type === "choice" &&
        !entry.options?.includes(String(entry.default))
      ) {
        issue(
          `its default "${String(entry.default)}" isn't one of its options.`,
        );
      }
    }
  });
export type EntityField = z.infer<typeof field>;

export const entityDescription = z
  .strictObject({
    // The singular, as code names one: vendor.
    name,
    // The plural, the table's and the routes' name: vendors.
    plural: name,
    // What a person reads: Vendors.
    label: z
      .string()
      .regex(
        /^[^"'`\\{}<>$]+$/,
        "A label holds no quote, backslash, brace, angle bracket or $.",
      ),
    // Who works on them: an employee's live under /admin and /api/admin, a
    // customer's at the root.
    access: z.enum(["employee", "customer"]),
    fields: z.array(field).min(1),
  })
  .superRefine((entity, context) => {
    const names = entity.fields.map((entry) => entry.name);
    names.forEach((entry, index) => {
      if (names.indexOf(entry) !== index) {
        context.addIssue({
          code: "custom",
          path: ["fields", index, "name"],
          message: `The field "${entry}" is named twice.`,
        });
      }
      if (["id", "seq", "created"].includes(entry)) {
        context.addIssue({
          code: "custom",
          path: ["fields", index, "name"],
          message: `"${entry}" is the generator's own.`,
        });
      }
    });
    if (!entity.fields.some((entry) => entry.required)) {
      context.addIssue({
        code: "custom",
        path: ["fields"],
        message: "At least one field is required, for the form and its test.",
      });
    }
  });
export type EntityDescription = z.infer<typeof entityDescription>;
