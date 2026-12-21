"use client";

import { validateSpec, type Spec } from "@json-render/core";
import { useUIStream } from "@json-render/react";
import { LoaderCircle, Pencil, Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/atoms/alert";
import { Button } from "@/components/atoms/button";
import { Textarea } from "@/components/atoms/textarea";
import { isSendKey } from "@/components/molecules/chat-input";
import { CodeBlock } from "@/components/molecules/code-block";
import { GeneratedUI } from "@/components/organisms/generated-ui";

// The curriculum's 3 scenarios, as WorkBot's: a dashboard, a form and a
// data view, each on the live requests.
export const EXAMPLES = [
  {
    label: "Operations dashboard",
    prompt:
      "An operations dashboard: the requests by status, by team and by priority, the share that's done, and a table of the latest requests.",
  },
  {
    label: "Intake form",
    prompt:
      "A form to file a new request, with its title, details, team and priority, that shows the outcome once it's sent.",
  },
  {
    label: "Timeline",
    prompt:
      "A timeline of the latest requests, newest first, with each one's team, priority and status.",
  },
] as const;

// The parts a finished page refers to that never arrived, such as a card's
// chart when the stream ended early. The rest of the page still draws.
export function missingParts(spec: Spec | null): number {
  if (!spec?.root) return 0;
  return validateSpec(spec).issues.filter(
    (issue) =>
      issue.code === "missing_child" || issue.code === "root_not_found",
  ).length;
}

// Describe a page, and WorkBot builds it from the catalog's components while
// the description box stays above it. The page draws as its patches arrive.
// Once a page is on screen, a description changes it: the page goes back to
// the model, which edits it instead of starting over.
export function Generator() {
  const { spec, isStreaming, error, send, clear, rawLines } = useUIStream({
    api: "/api/generate",
  });
  const [prompt, setPrompt] = useState("");
  // Each fresh page gets a new GeneratedUI, so no state carries over from the
  // page before, such as a form's outcome. An edit keeps it, so what the
  // person entered stays.
  const [run, setRun] = useState(0);
  const [asked, setAsked] = useState(false);
  const [editing, setEditing] = useState(false);

  const started = Boolean(spec?.root);

  function generate(description: string, fresh: boolean) {
    const text = description.trim();
    if (!text || isStreaming) return;
    setAsked(true);
    if (fresh || !started) {
      setEditing(false);
      setRun((n) => n + 1);
      void send(text);
    } else {
      setEditing(true);
      setPrompt("");
      void send(text, { previousSpec: spec });
    }
  }

  // A text stream carries no error events, so a reply that ended with no root
  // is the only sign the model failed or wrote no page.
  const empty = asked && !isStreaming && !error && !started;
  const missing = isStreaming ? 0 : missingParts(spec);

  return (
    <div className="grid grid-cols-1 gap-8">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          generate(prompt, false);
        }}
      >
        <Textarea
          aria-label={started ? "Describe a change" : "Describe a page"}
          placeholder={
            started
              ? "Describe a change to this page, such as: make the team chart a pie. Shift+Enter adds a line."
              : "Describe a page, such as a dashboard of the urgent requests. Shift+Enter adds a line."
          }
          rows={2}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (!isSendKey(event)) return;
            event.preventDefault();
            generate(prompt, false);
          }}
          className="max-h-48 min-h-16 resize-none"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={isStreaming || !prompt.trim()}>
            {isStreaming ? (
              <LoaderCircle className="animate-spin" />
            ) : started ? (
              <Pencil />
            ) : (
              <Sparkles />
            )}
            {isStreaming
              ? editing
                ? "Changing…"
                : "Building…"
              : started
                ? "Change the page"
                : "Build the page"}
          </Button>
          {started && !isStreaming ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                clear();
                setPrompt("");
                setAsked(false);
                setEditing(false);
              }}
            >
              <Plus />
              New page
            </Button>
          ) : null}
          <span className="text-sm text-muted-foreground">
            {started ? "or start over with" : "or try"}
          </span>
          {EXAMPLES.map((example) => (
            <Button
              key={example.label}
              type="button"
              variant="outline"
              size="sm"
              disabled={isStreaming}
              onClick={() => {
                setPrompt(example.prompt);
                generate(example.prompt, true);
              }}
            >
              {example.label}
            </Button>
          ))}
        </div>
      </form>

      {isStreaming ? (
        <p
          role="status"
          className="flex items-center gap-2 text-sm text-muted-foreground"
        >
          <span className="size-2.5 animate-pulse rounded-full bg-muted-foreground" />
          {editing
            ? "Changing the page…"
            : started
              ? "Adding to the page…"
              : "Building the page…"}
        </p>
      ) : null}
      {isStreaming && !started ? (
        <div aria-hidden="true" className="grid gap-4">
          <div className="h-7 w-1/3 animate-pulse rounded-md bg-muted" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
            <div className="h-24 animate-pulse rounded-xl bg-muted" />
          </div>
          <div className="h-48 animate-pulse rounded-xl bg-muted" />
        </div>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>WorkBot couldn&apos;t build the page</AlertTitle>
          <AlertDescription>{error.message}</AlertDescription>
        </Alert>
      ) : null}
      {empty ? (
        <Alert>
          <AlertTitle>No page came back</AlertTitle>
          <AlertDescription>
            The model finished without a page. Try again, or describe it another
            way.
          </AlertDescription>
        </Alert>
      ) : null}
      {missing > 0 ? (
        <Alert>
          <AlertTitle>Part of the page didn&apos;t arrive</AlertTitle>
          <AlertDescription>
            {missing === 1
              ? "1 part the page refers to never came."
              : `${missing} parts the page refers to never came.`}{" "}
            Build it again to fill them in.
          </AlertDescription>
        </Alert>
      ) : null}
      {started ? (
        <GeneratedUI key={run} spec={spec} loading={isStreaming} />
      ) : null}
      {/* The spec the page was drawn from, to see what the model chose. */}
      {started && !isStreaming ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">
            The page&apos;s JSON, from {rawLines.length} patches
          </summary>
          <CodeBlock className="mt-3 max-h-96 overflow-auto rounded-lg bg-muted p-4 text-xs">
            {JSON.stringify(spec, null, 2)}
          </CodeBlock>
        </details>
      ) : null}
    </div>
  );
}
