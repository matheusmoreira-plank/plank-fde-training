import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import type { AskedQuery } from "@/lib/sheet-model";

// One query the model ran on a sheet: its SQL, then its rows, or why it was
// refused or failed, so a reader can check the answer above it.
export function QueryResult({ query }: { query: AskedQuery }) {
  return (
    <div className="flex flex-col gap-2">
      <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
        <code>{query.sql}</code>
      </pre>
      {query.error !== null ? (
        <p className="text-sm text-destructive">Not run: {query.error}</p>
      ) : query.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rows.</p>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {query.columns.map((column, index) => (
                  <TableHead key={index}>{column}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.rows.map((row, index) => (
                <TableRow key={index}>
                  {row.map((value, cell) => (
                    <TableCell key={cell}>
                      {value === null ? "null" : String(value)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {query.more && (
            <p className="text-xs text-muted-foreground">
              The query returned more rows; the first 50 are shown.
            </p>
          )}
        </>
      )}
    </div>
  );
}
