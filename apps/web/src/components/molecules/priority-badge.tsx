import type { ComponentProps } from "react";
import { Badge } from "@/components/atoms/badge";
import { PRIORITY_LABELS, type Priority } from "@/lib/request-model";

const variants = {
  urgent: "destructive",
  high: "default",
  normal: "secondary",
  low: "outline",
} as const satisfies Record<Priority, ComponentProps<typeof Badge>["variant"]>;

export function PriorityBadge({ priority }: { priority: Priority }) {
  return (
    <Badge variant={variants[priority]}>{PRIORITY_LABELS[priority]}</Badge>
  );
}
