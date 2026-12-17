import type { ComponentProps } from "react";
import { Badge } from "@/components/atoms/badge";
import { STATUS_LABELS, type Status } from "@/lib/request-model";

const variants = {
  open: "default",
  in_progress: "secondary",
  done: "outline",
} as const satisfies Record<Status, ComponentProps<typeof Badge>["variant"]>;

export function StatusBadge({ status }: { status: Status }) {
  return <Badge variant={variants[status]}>{STATUS_LABELS[status]}</Badge>;
}
