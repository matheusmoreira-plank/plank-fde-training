import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { SheetQuestion } from "@/components/organisms/sheet-question";
import { askSheet } from "@/app/admin/sheets/actions";
import { Guarded } from "@/lib/guard";
import { getSheet } from "@/lib/sheets";

export const metadata: Metadata = { title: "Sheet" };

// A question is an agent's few model calls and its queries.
export const maxDuration = 120;

const number = (value: number) =>
  value.toLocaleString("en-US", { maximumFractionDigits: 2 });

async function SheetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sheet = await getSheet(id);
  if (!sheet) notFound();
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight break-words">
          {sheet.name}
        </h1>
        <p className="text-sm text-muted-foreground">
          {sheet.rowCount.toLocaleString("en-US")} rows, uploaded{" "}
          {sheet.createdAt.slice(0, 16).replace("T", " ")} UTC
          {sheet.uploader ? ` by ${sheet.uploader}` : ""}.
        </p>
      </div>
      <SheetQuestion action={askSheet.bind(null, sheet.id)} />
      <section className="flex flex-col gap-2" aria-labelledby="columns">
        <h2 id="columns" className="text-lg font-semibold tracking-tight">
          Columns
        </h2>
        <p className="text-sm text-muted-foreground">
          Each column has the type every one of its values parsed as, or text.
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Header</TableHead>
              <TableHead>In SQL</TableHead>
              <TableHead>Type</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sheet.columns.map((column) => (
              <TableRow key={column.name}>
                <TableCell>{column.header}</TableCell>
                <TableCell className="font-mono">{column.name}</TableCell>
                <TableCell className="font-mono">{column.type}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="totals">
        <h2 id="totals" className="text-lg font-semibold tracking-tight">
          Totals
        </h2>
        {sheet.totals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            The sheet has no totals row to check.
          </p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {sheet.totals.map((total) => (
              <li key={total.column}>
                <span className="font-mono">{total.column}</span>: the totals
                row says {number(total.stated)}, and the rows sum to{" "}
                {number(total.sum)}:{" "}
                {total.reconciled
                  ? "reconciled."
                  : `off by ${number(total.stated - total.sum)}.`}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function GuardedSheetPage(props: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/sheets">
        <SheetPage {...props} />
      </Guarded>
    </Suspense>
  );
}
