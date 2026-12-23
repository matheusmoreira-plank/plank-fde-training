import type { ComponentProps } from "react";
import { Badge } from "@/components/atoms/badge";
import { INBOX_STATUS_LABELS, type InboxStatus } from "@/lib/inbox-model";

const variants = {
  received: "secondary",
  extracted: "secondary",
  awaiting_review: "outline",
  stored: "default",
  rejected: "destructive",
  expired: "destructive",
  failed: "destructive",
} as const satisfies Record<
  InboxStatus,
  ComponentProps<typeof Badge>["variant"]
>;

// Where a document's run is, in the inbox.
export function InboxStatusBadge({ status }: { status: InboxStatus }) {
  return (
    <Badge variant={variants[status]}>{INBOX_STATUS_LABELS[status]}</Badge>
  );
}
