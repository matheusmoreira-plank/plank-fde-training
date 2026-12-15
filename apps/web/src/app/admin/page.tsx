import type { Metadata } from "next";

export const metadata: Metadata = {
  // The admin layout's title template applies to its child pages, not to
  // this page in the same segment, so the title names the section itself.
  title: "Admin overview",
};

export default function AdminOverviewPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <p className="text-muted-foreground">
        Request counts by status and the latest requests will show here.
      </p>
    </>
  );
}
