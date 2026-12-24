"use client";

import { cn } from "cn";
import { Check, Copy } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/atoms/button";

// Writes text to the clipboard and says whether it landed. The clipboard is
// missing in an insecure context and rejects when access is refused; both
// resolve false instead of throwing.
export async function copyText(
  text: string,
  clipboard: Pick<Clipboard, "writeText"> | undefined,
): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// A code block from Markdown, with a button that copies its code. It copies
// the block's textContent, so the copy holds the code, not the highlighting
// markup around it. A status region announces the result to screen readers.
export function CodeBlock({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const pre = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    const ok = await copyText(
      pre.current?.textContent ?? "",
      navigator.clipboard,
    );
    setCopied(ok);
    setFailed(!ok);
    setTimeout(() => {
      setCopied(false);
      setFailed(false);
    }, 2000);
  }

  return (
    <div className="relative">
      <pre ref={pre} className={cn("pr-12", className)}>
        {children}
      </pre>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2 text-muted-foreground"
        aria-label={copied ? "Copied" : "Copy code"}
        onClick={copy}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      <span role="status" className="sr-only">
        {copied ? "Copied" : failed ? "Copy failed" : ""}
      </span>
    </div>
  );
}
