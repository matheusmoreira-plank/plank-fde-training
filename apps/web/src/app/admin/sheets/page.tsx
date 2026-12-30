import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FileUpload } from "@/components/molecules/file-upload";
import { uploadSheet } from "@/app/admin/sheets/actions";
import { config } from "@/lib/config";
import { Guarded } from "@/lib/guard";
import { settings } from "@/lib/settings";
import { listSheets } from "@/lib/sheets";

export const metadata: Metadata = { title: "Sheets" };

function SheetsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Sheets</h1>
        <p className="text-sm text-muted-foreground">
          Excel exports, kept for {settings().retention.sheets} days. A sheet
          never enters a prompt: WorkBot reads its first worksheet into typed
          columns, checks its totals row against its rows, and answers questions
          about it in SQL, which it shows under each answer.
        </p>
      </div>
      <FileUpload
        action={uploadSheet}
        name="sheet"
        accept=".xlsx"
        label="Upload a workbook"
        busy="Reading the sheet…"
        limitBytes={config.uploadLimitBytes}
      />
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the sheets…</p>}
      >
        <Sheets />
      </Suspense>
    </>
  );
}

async function Sheets() {
  const sheets = await listSheets();
  if (sheets.length === 0) {
    return <p className="text-sm text-muted-foreground">No sheets yet.</p>;
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Sheet</TableHead>
          <TableHead>Rows</TableHead>
          <TableHead>Columns</TableHead>
          <TableHead>Totals</TableHead>
          <TableHead>Uploaded</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sheets.map((sheet) => {
          const off = sheet.totals.filter((total) => !total.reconciled);
          return (
            <TableRow key={sheet.id}>
              <TableCell>
                <Link
                  href={`/admin/sheets/${sheet.id}`}
                  className="underline underline-offset-4"
                >
                  {sheet.name}
                </Link>
              </TableCell>
              <TableCell>{sheet.rowCount.toLocaleString("en-US")}</TableCell>
              <TableCell>{sheet.columns.length}</TableCell>
              <TableCell>
                {sheet.totals.length === 0
                  ? "No totals row"
                  : off.length === 0
                    ? "Reconciled"
                    : `${off.length} off`}
              </TableCell>
              <TableCell>
                {sheet.createdAt.slice(0, 16).replace("T", " ")} UTC
                {sheet.uploader ? `, ${sheet.uploader}` : ""}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// For a viewer, signed in; the upload takes an agent (src/lib/guard.tsx).
export default function GuardedSheetsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="viewer" path="/admin/sheets">
        <SheetsPage />
      </Guarded>
    </Suspense>
  );
}
