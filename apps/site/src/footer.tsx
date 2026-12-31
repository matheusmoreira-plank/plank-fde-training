import { site } from "@/site";

// The author and the date on every page (Day 38), with the source and the
// plain-text version.
export function SiteFooter() {
  return (
    <footer className="mx-auto w-full max-w-5xl px-6 pb-12 text-sm text-foreground/60 sm:px-10">
      By{" "}
      <a href={site.author.url} className="underline underline-offset-4">
        {site.author.name}
      </a>
      . Updated <time dateTime={site.updated}>{site.updated}</time>. The source
      is{" "}
      <a href={site.repository} className="underline underline-offset-4">
        on GitHub
      </a>
      , and the site as plain text is at{" "}
      <a href="/llms.txt" className="underline underline-offset-4">
        /llms.txt
      </a>
      . The market research behind it is at{" "}
      <a href="/research" className="underline underline-offset-4">
        /research
      </a>
      .
    </footer>
  );
}
