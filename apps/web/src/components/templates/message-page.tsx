import type { ReactNode } from "react";

// A page that says one thing, such as a 404 or an error: a small label, a
// heading, a sentence or two, and the ways out.
export function MessagePage({
  label,
  title,
  children,
  actions,
}: {
  label: string;
  title: string;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 px-6 py-16">
      <p className="font-mono text-sm text-muted-foreground">{label}</p>
      <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="max-w-prose text-lg text-muted-foreground">{children}</p>
      <div className="flex flex-wrap gap-3">{actions}</div>
    </main>
  );
}
