import { Button } from "@/components/atoms/button";
import {
  MEMORY_KIND_LABELS,
  MEMORY_KINDS,
  type Memory,
} from "@/lib/memory-model";

export type MemoryListProps = {
  memories: readonly Memory[];
  // Server Functions: one forgets the memory with the id it's bound to, the
  // other all of the visitor's memories.
  forgetAction(id: string): Promise<void>;
  forgetAllAction(): Promise<void>;
};

// What WorkBot remembers about the visitor, grouped by kind, each with a
// Forget button, and a way to forget everything behind one more step.
export function MemoryList({
  memories,
  forgetAction,
  forgetAllAction,
}: MemoryListProps) {
  if (memories.length === 0) {
    return (
      <p className="text-muted-foreground">
        WorkBot doesn&apos;t remember anything about you yet. Tell it about your
        team, your work or how you like answers in the chat, and it will keep
        what lasts.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-8">
      {MEMORY_KINDS.map((kind) => {
        const items = memories.filter((entry) => entry.kind === kind);
        if (items.length === 0) return null;
        return (
          <section
            key={kind}
            aria-labelledby={`memories-${kind}`}
            className="grid gap-3"
          >
            <h2
              id={`memories-${kind}`}
              className="text-lg font-semibold tracking-tight"
            >
              {MEMORY_KIND_LABELS[kind]}
            </h2>
            <ul className="divide-y rounded-xl border">
              {items.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-center justify-between gap-4 px-4 py-3"
                >
                  <span className="min-w-0 text-sm">{entry.text}</span>
                  <form action={forgetAction.bind(null, entry.id)}>
                    <Button
                      type="submit"
                      variant="ghost"
                      size="sm"
                      aria-label={`Forget: ${entry.text}`}
                    >
                      Forget
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <details className="grid gap-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          Forget everything
        </summary>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p>
            {memories.length === 1
              ? "WorkBot will forget the 1 thing it remembers about you."
              : `WorkBot will forget all ${memories.length} things it remembers about you.`}
          </p>
          <form action={forgetAllAction}>
            <Button type="submit" variant="destructive" size="sm">
              Forget all
            </Button>
          </form>
        </div>
      </details>
    </div>
  );
}
