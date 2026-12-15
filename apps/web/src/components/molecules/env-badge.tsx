import type { ComponentProps } from "react";
import { Badge } from "@/components/atoms/badge";

// Components can't import from config, so the environments are listed here.
// The page passes config.environment in, so TypeScript flags any drift.
const variants = {
  production: "default",
  preview: "secondary",
  development: "outline",
} as const satisfies Record<string, ComponentProps<typeof Badge>["variant"]>;

export type EnvBadgeProps = {
  environment: keyof typeof variants;
};

export function EnvBadge({ environment }: EnvBadgeProps) {
  return <Badge variant={variants[environment]}>{environment}</Badge>;
}
