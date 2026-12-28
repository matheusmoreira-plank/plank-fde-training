import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import type { Table as Rows } from "@/lib/eval-model";

// Day 23's research agent on 3 frameworks, its totals as docs/frameworks.md
// gives them, cell by cell: the first column names, the rest count.
export function FrameworkComparison({ table }: { table: Rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {table.header.map((cell, index) => (
            <TableHead key={cell} className={index > 0 ? "text-right" : ""}>
              {cell}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.rows.map((row) => (
          <TableRow key={row[0]}>
            {row.map((cell, index) => (
              <TableCell
                key={table.header[index] ?? index}
                className={
                  index > 0 ? "text-right tabular-nums" : "font-medium"
                }
              >
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
