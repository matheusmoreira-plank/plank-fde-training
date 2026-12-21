"use client";

import { useUIStream } from "@json-render/react";
import { LoaderCircle, Sparkles } from "lucide-react";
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

// Describe a page, and WorkBot builds it from the catalog's components while
// the description box stays above it. The page draws as its patches arrive.
export function Generator() {
  const { spec, isStreaming, error, send, rawLines } = useUIStream({
    api: "/api/generate",
  });
  const [prompt, setPrompt] = useState("");
  // Each fresh page gets a new GeneratedUI, so no state carries over from the
  // page before, such as a form's outcome.
  const [run, setRun] = useState(0);

  function generate(description: string) {
    const text = description.trim();
    if (!text || isStreaming) return;
    setRun((n) => n + 1);
    void send(text);
  }

  const started = Boolean(spec?.root);
  // A text stream carries no error events, so a reply that ended with no root
  // is the only sign the model failed or wrote no page.
  const empty = run > 0 && !isStreaming && !error && !started;

  return (
    <div className="grid grid-cols-1 gap-8">
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          generate(prompt);
        }}
      >
        <Textarea
          aria-label="Describe a page"
          placeholder="Describe a page, such as a dashboard of the urgent requests. Shift+Enter adds a line."
          rows={2}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (!isSendKey(event)) return;
            event.preventDefault();
            generate(prompt);
          }}
          className="max-h-48 min-h-16 resize-none"
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={isStreaming || !prompt.trim()}>
            {isStreaming ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Sparkles />
            )}
            {isStreaming ? "Building…" : "Build the page"}
          </Button>
          <span className="text-sm text-muted-foreground">or try</span>
          {EXAMPLES.map((example) => (
            <Button
              key={example.label}
              type="button"
              variant="outline"
              size="sm"
              disabled={isStreaming}
              onClick={() => {
                setPrompt(example.prompt);
                generate(example.prompt);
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
          {started ? "Adding to the page…" : "Building the page…"}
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
