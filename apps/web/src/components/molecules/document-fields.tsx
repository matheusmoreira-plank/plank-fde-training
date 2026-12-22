import { Fragment, type ReactNode } from "react";
import { z } from "zod";
import { Badge } from "@/components/atoms/badge";
import { schemas, type StoredDocument } from "@/lib/document-model";

// A field's name in words: unitPrice becomes "Unit price".
function label(field: string): string {
  const words = field.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const missing = <span className="text-muted-foreground">Not stated</span>;

// The schema under a nullable one, or nothing for a value no schema covers.
function inner(schema: z.ZodType | undefined): z.ZodType | undefined {
  return schema instanceof z.ZodNullable
    ? (schema.unwrap() as z.ZodType)
    : schema;
}

// A record's fields in the schema's order, then any it doesn't name, each
// with its own schema. Postgres keeps a jsonb object's keys in its own
// order, so the stored record can't say which field comes first.
function ordered(
  record: Record<string, unknown>,
  schema: z.ZodType | undefined,
): [string, unknown, z.ZodType | undefined][] {
  const object = inner(schema);
  const shape: Record<string, z.ZodType> =
    object instanceof z.ZodObject ? object.shape : {};
  const keys = [
    ...Object.keys(shape).filter((key) => key in record),
    ...Object.keys(record).filter((key) => !(key in shape)),
  ];
  return keys.map((key) => [key, record[key], shape[key]]);
}

function show(value: unknown, schema?: z.ZodType): ReactNode {
  if (value === null || value === undefined || value === "") return missing;
  if (typeof value === "number") {
    return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="text-muted-foreground">None</span>;
    }
    const list = inner(schema);
    const element =
      list instanceof z.ZodArray ? (list.element as z.ZodType) : undefined;
    // A list of records, such as an invoice's lines, is a table.
    if (value.every((item) => typeof item === "object" && item !== null)) {
      const columns = ordered(
        Object.assign({}, ...value) as Record<string, unknown>,
        element,
      );
      return (
        <div className="overflow-x-auto">
          <table className="text-left">
            <thead>
              <tr>
                {columns.map(([column]) => (
                  <th
                    key={column}
                    className="pr-4 font-medium text-muted-foreground"
                  >
                    {label(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {value.map((item, row) => (
                <tr key={row}>
                  {columns.map(([column, , cell]) => (
                    <td key={column} className="pr-4 align-top">
                      {show((item as Record<string, unknown>)[column], cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    return (
      <ul className="list-disc pl-5">
        {value.map((item, index) => (
          <li key={index}>{show(item, element)}</li>
        ))}
      </ul>
    );
  }
  return (
    <span>
      {ordered(value as Record<string, unknown>, schema).map(
        ([key, field, fieldSchema], index) => (
          <Fragment key={key}>
            {index > 0 && ", "}
            {label(key)}: {show(field, fieldSchema)}
          </Fragment>
        ),
      )}
    </span>
  );
}

// A document's record as WorkBot read it, field by field, in its schema's
// order. A field under the review threshold gets a Check badge, with the
// model's confidence in it, so a person checks only the doubtful ones.
export function DocumentFields({ document }: { document: StoredDocument }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
      {ordered(document.data, schemas[document.type]).map(
        ([field, value, schema]) => {
          const doubtful = document.review.includes(field);
          return (
            <Fragment key={field}>
              <dt className="flex items-start gap-2 font-medium text-muted-foreground">
                {label(field)}
                {doubtful && (
                  <Badge
                    variant="outline"
                    title={`WorkBot's confidence: ${Math.round((document.confidence[field] ?? 0) * 100)}%`}
                  >
                    Check
                  </Badge>
                )}
              </dt>
              <dd className="break-words">{show(value, schema)}</dd>
            </Fragment>
          );
        },
      )}
    </dl>
  );
}
