import {
  CircleAlert,
  CircleCheck,
  CircleSlash,
  LoaderCircle,
} from "lucide-react";
import type { ReactNode } from "react";

// The states a tool part of a UI message moves through. WorkBot's tools need
// no approval, but the approval states are named so every state shows.
export type ToolCallState =
  | "input-streaming"
  | "input-available"
  | "approval-requested"
  | "approval-responded"
  | "output-available"
  | "output-error"
  | "output-denied";

export type ToolCallProps = {
  name: string;
  state: ToolCallState;
  input: unknown;
  output?: unknown;
  errorText?: string;
  // Whether the reply has ended, by Stop or a failure, while this call was
  // still running. The call then never returns, so it stops spinning.
  interrupted?: boolean;
};

// What each of WorkBot's tools is doing, and what it did.
const VERBS: Record<string, { running: string; done: string }> = {
  calculator: { running: "Calculating", done: "Calculated" },
  read_url: { running: "Reading the page", done: "Read the page" },
  save_note: { running: "Saving a note", done: "Saved a note" },
  web_search: { running: "Searching the web", done: "Searched the web" },
  find: {
    running: "Searching the knowledge base for",
    done: "Searched the knowledge base for",
  },
  ls: { running: "Listing", done: "Listed" },
  cat: { running: "Reading", done: "Read" },
  grep: { running: "Looking for", done: "Looked for" },
};

// The input field that says what a call is about, such as the expression.
const SUBJECTS: Record<string, string> = {
  calculator: "expression",
  read_url: "url",
  save_note: "title",
  web_search: "query",
  find: "query",
  ls: "path",
  cat: "path",
  grep: "pattern",
};

type Phase = "running" | "interrupted" | "done" | "failed";

function phaseOf(state: ToolCallState, interrupted = false): Phase {
  if (state === "output-available") return "done";
  if (state === "output-error" || state === "output-denied") return "failed";
  return interrupted ? "interrupted" : "running";
}

function subjectOf(name: string, input: unknown): string | undefined {
  const field = SUBJECTS[name];
  if (!field || typeof input !== "object" || input === null) return undefined;
  const value = (input as Record<string, unknown>)[field];
  return typeof value === "string" && value ? value : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

// The call's one-line label, such as "Calculating 1234 * 5678…", then
// "Calculated 1234 * 5678 = 7006652", "calculator failed", or "calculator
// didn't finish" when the reply ended first.
export function toolCallLabel({
  name,
  state,
  input,
  output,
  interrupted,
}: ToolCallProps): string {
  const verbs = VERBS[name] ?? { running: `Running ${name}`, done: name };
  const subject = subjectOf(name, input);
  if (phaseOf(state, interrupted) === "interrupted") {
    return `${name} didn't finish`;
  }
  switch (state) {
    case "input-streaming":
    case "input-available":
    case "approval-responded":
      return `${verbs.running}${subject ? ` ${subject}` : ""}…`;
    case "approval-requested":
      return `Waiting for approval to run ${name}`;
    case "output-available":
      if (name === "calculator" && subject && output !== undefined) {
        return `${verbs.done} ${subject} = ${text(output)}`;
      }
      return `${verbs.done}${subject ? ` ${subject}` : ""}`;
    case "output-error":
      return `${name} failed`;
    case "output-denied":
      return `${name} was denied`;
  }
}

const ICONS: Record<Phase, ReactNode> = {
  running: <LoaderCircle className="size-4 animate-spin" aria-hidden />,
  done: <CircleCheck className="size-4" aria-hidden />,
  failed: <CircleAlert className="size-4 text-destructive" aria-hidden />,
  interrupted: <CircleSlash className="size-4" aria-hidden />,
};

// One tool call in a reply, as a collapsible panel. Its label follows the
// call's state, and opening it shows the raw input and the output or error.
export function ToolCall(props: ToolCallProps) {
  const { state, input, output, errorText, interrupted } = props;
  const phase = phaseOf(state, interrupted);
  return (
    <details
      className="group rounded-lg border bg-muted/40 text-sm"
      data-state={phase === "interrupted" ? "interrupted" : state}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-muted-foreground select-none hover:text-foreground">
        {ICONS[phase]}
        <span className="min-w-0 flex-1 truncate">{toolCallLabel(props)}</span>
        <span className="text-xs group-open:hidden">Show</span>
        <span className="hidden text-xs group-open:inline">Hide</span>
      </summary>
      <div className="grid gap-2 border-t px-3 py-2">
        <p className="text-xs font-medium text-muted-foreground">Input</p>
        <pre className="max-h-40 overflow-auto rounded-md bg-background p-2 font-mono text-xs whitespace-pre-wrap">
          {input === undefined ? "…" : text(input)}
        </pre>
        {phase === "done" && (
          <>
            <p className="text-xs font-medium text-muted-foreground">Result</p>
            <pre className="max-h-64 overflow-auto rounded-md bg-background p-2 font-mono text-xs whitespace-pre-wrap">
              {output === undefined ? "No result" : text(output)}
            </pre>
          </>
        )}
        {phase === "interrupted" && (
          <p className="text-xs text-muted-foreground">
            The reply stopped before this call returned.
          </p>
        )}
        {phase === "failed" && (
          <>
            <p className="text-xs font-medium text-muted-foreground">Error</p>
            <p className="text-xs text-destructive">
              {errorText ?? "The call was denied."}
            </p>
          </>
        )}
      </div>
    </details>
  );
}
