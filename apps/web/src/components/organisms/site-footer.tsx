import Link from "next/link";

type SiteFooterProps = {
  commit: string;
};

export function SiteFooter({ commit }: SiteFooterProps) {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-6 text-sm text-muted-foreground">
        <p>WorkBot, built during Plank&apos;s AI FDE course.</p>
        <Link
          href="/admin/settings"
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          Build <code className="font-mono">{commit}</code>
        </Link>
      </div>
    </footer>
  );
}
