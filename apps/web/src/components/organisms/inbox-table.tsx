import Link from "next/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/atoms/table";
import { FiledAt } from "@/components/molecules/filed-at";
import { InboxStatusBadge } from "@/components/molecules/inbox-status-badge";
import {
  ReviewForm,
  type ReviewFormProps,
} from "@/components/molecules/review-form";
import { reviewFields } from "@/lib/corrections";
import { DOCUMENT_KIND_LABELS, fieldLabel } from "@/lib/document-model";
import { type InboxItem, REVIEW_DAYS } from "@/lib/inbox-model";
import { TEAM_LABELS } from "@/lib/request-model";
import { plainReason } from "@/lib/failure-reasons";

export type InboxTableProps = {
  items: readonly InboxItem[];
  review: ReviewFormProps["action"];
};

function Answer({
  item,
  review,
}: {
  item: InboxItem;
  review: ReviewFormProps["action"];
}) {
  if (item.decision) {
    const answered = item.decision === "approve" ? "Approved" : "Rejected";
    if (!item.answerWaiting) {
      return (
        <p className="text-sm text-muted-foreground">
          {item.decision === "approve"
            ? "Approved; WorkBot is filing it."
            : "Rejected; WorkBot is closing it."}
        </p>
      );
    }
    // The run hasn't taken the answer, so it acts on it when its wait ends.
    const ends = new Date(
      new Date(item.waitingSince ?? item.updatedAt).getTime() +
        REVIEW_DAYS * 24 * 60 * 60 * 1_000,
    ).toISOString();
    return (
      <p role="status" className="text-sm text-destructive">
        {answered}, but the run hasn&apos;t taken the answer, so it acts on it
        when the wait ends, by <FiledAt createdAt={ends} /> UTC.
      </p>
    );
  }
  if (!item.type || !item.data) return null;
  return (
    <div className="flex flex-col gap-3">
      {item.held.map((flag) => (
        // A flag is the rule, its field, its team and its reason, as one
        // whose reason changed is kept beside the old.
        <p
          key={`${flag.rule}-${flag.field}-${flag.for}-${flag.reason}`}
          className="text-sm"
        >
          {fieldLabel(flag.field)} is flagged for{" "}
          {TEAM_LABELS[flag.for] ?? flag.for}: {flag.reason}.
        </p>
      ))}
      {/* A new round's form starts anew, from the record as it stands. */}
      <ReviewForm
        key={item.reviewRound}
        action={review}
        id={item.id}
        round={item.reviewRound}
        fields={reviewFields(item.type, item.data, item.review)}
      />
    </div>
  );
}

// The document inbox: each document, where its run is and what WorkBot was
// unsure of. A document that waits for a reviewer gets its review below it,
// and a filed one links to its request.
export function InboxTable({ items, review }: InboxTableProps) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed p-8">
        <p className="font-medium">No documents yet</p>
        <p className="text-sm text-muted-foreground">
          Upload invoices, letters, forms or job postings, and each shows up
          here as WorkBot reads it.
        </p>
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Document</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>To check</TableHead>
          <TableHead className="text-right">Received (UTC)</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.flatMap((item) => {
          const rows = [
            <TableRow key={item.id}>
              <TableCell className="max-w-56 align-top whitespace-normal">
                {item.requestId && item.status === "stored" ? (
                  <Link
                    href={`/requests/${item.requestId}`}
                    className="font-medium break-words underline-offset-4 hover:underline"
                  >
                    {item.name}
                  </Link>
                ) : (
                  <span className="font-medium break-words">{item.name}</span>
                )}
                <p className="text-sm text-muted-foreground">
                  {item.type ? DOCUMENT_KIND_LABELS[item.type] : "Not read yet"}
                  {item.uploaderName ? ` · from ${item.uploaderName}` : ""}
                </p>
                {item.error && (
                  <>
                    <p className="text-sm break-words text-destructive">
                      {plainReason(item.error) ?? item.error}
                    </p>
                    {plainReason(item.error) && (
                      <p className="text-xs break-words text-muted-foreground">
                        {item.error}
                      </p>
                    )}
                  </>
                )}
                {item.status === "failed" && (
                  <p className="text-xs text-muted-foreground">
                    Its run is kept on{" "}
                    <Link
                      href="/admin/jobs"
                      className="underline underline-offset-4"
                    >
                      Jobs
                    </Link>
                    , to send back once the cause is fixed.
                  </p>
                )}
              </TableCell>
              <TableCell className="align-top">
                <InboxStatusBadge status={item.status} />
              </TableCell>
              <TableCell className="max-w-40 align-top whitespace-normal text-sm">
                {item.review.length > 0
                  ? item.review.map(fieldLabel).join(", ")
                  : item.data
                    ? "Nothing"
                    : ""}
              </TableCell>
              <TableCell className="text-right align-top text-sm">
                <FiledAt createdAt={item.createdAt} />
              </TableCell>
            </TableRow>,
          ];
          if (item.status === "awaiting_review") {
            rows.push(
              <TableRow key={`${item.id}-review`} className="bg-muted/30">
                <TableCell colSpan={4} className="whitespace-normal">
                  <Answer item={item} review={review} />
                </TableCell>
              </TableRow>,
            );
          }
          return rows;
        })}
      </TableBody>
    </Table>
  );
}
