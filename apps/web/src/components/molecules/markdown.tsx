import { cn } from "cn";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { CodeBlock } from "@/components/molecules/code-block";

// Defined once, so a streamed update keeps the code blocks already rendered,
// with their scroll position and copy state, instead of creating new ones. A
// wide table scrolls on its own rather than widening the page. A # heading
// becomes an h2, as the page already has its h1.
const components: Components = {
  h1: ({ children }) => <h2>{children}</h2>,
  pre: ({ children, className }) => (
    <CodeBlock className={className}>{children}</CodeBlock>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

// Renders a Markdown string as styled prose, on the server for a policy or in
// the browser for a chat reply as it streams. react-markdown skips raw HTML,
// so a document or a model can't inject markup into the page. It reads
// GitHub's Markdown, with tables, and highlights code blocks, each with a copy
// button. Inline code drops the typography plugin's backticks. Headings sit
// below the page's own h1, so they're scaled down to match.
export function Markdown({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "prose prose-theme prose-headings:font-semibold prose-headings:tracking-tight prose-h2:text-xl prose-code:before:content-none prose-code:after:content-none",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={components}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
