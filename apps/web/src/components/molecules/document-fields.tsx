import { Fragment, type ReactNode } from "react";
import { Badge } from "@/components/atoms/badge";
import type { StoredDocument } from "@/lib/document-model";

// A field's name in words: unitPrice becomes "Unit price".
function label(field: string): string {
  const words = field.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const missing = <span className="text-muted-foreground">Not stated</span>;

function show(value: unknown): ReactNode {
  if (value === null || value === undefined || value === "") return missing;
  if (typeof value === "number") {
    return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }
  if (typeof value !== "object") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0)
      return <span className="text-muted-foreground">None</span>;
    // A list of records, such as an invoice's lines, is a table.
    if (value.every((item) => typeof item === "object" && item !== null)) {
      const columns = [
        ...new Set(value.flatMap((item) => Object.keys(item as object))),
      ];
      return (
        <div className="overflow-x-auto">
          <table className="text-left">
            <thead>
              <tr>
                {columns.map((column) => (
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
                  {columns.map((column) => (
                    <td key={column} className="pr-4 align-top">
                      {show((item as Record<string, unknown>)[column])}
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
          <li key={index}>{show(item)}</li>
        ))}
      </ul>
    );
  }
  return (
    <span>
      {Object.entries(value).map(([key, inner], index) => (
        <Fragment key={key}>
          {index > 0 && ", "}
          {label(key)}: {show(inner)}
        </Fragment>
      ))}
    </span>
  );
}

// A document's record as WorkBot read it, field by field. A field under the
// review threshold gets a Check badge, with the model's confidence in it, so
// a person checks only the doubtful ones.
export function DocumentFields({ document }: { document: StoredDocument }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
      {Object.entries(document.data).map(([field, value]) => {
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
            <dd className="break-words">{show(value)}</dd>
          </Fragment>
        );
      })}
    </dl>
  );
}
