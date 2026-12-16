import ReactMarkdown from "react-markdown";

// Renders a Markdown string as styled prose on the server. react-markdown
// skips raw HTML, so a document can't inject markup into the page. Its
// headings sit below the page's own h1, so they're scaled down to match.
export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose prose-theme prose-headings:font-semibold prose-headings:tracking-tight prose-h2:text-xl">
      <ReactMarkdown>{children}</ReactMarkdown>
    </div>
  );
}
