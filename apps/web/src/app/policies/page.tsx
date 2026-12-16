import type { Metadata } from "next";
import { PoliciesTable } from "@/components/organisms/policies-table";
import { listPolicies } from "@/lib/policies";

export const metadata: Metadata = {
  title: "Policies",
};

// The policies are cached files that change only with a deploy, so the
// whole page prerenders at build time.
export default async function PoliciesPage() {
  const policies = await listPolicies();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Policies</h1>
        <p className="text-muted-foreground">
          The rules we work by, each kept current by the team that owns it.
        </p>
      </div>
      <PoliciesTable policies={policies} />
    </main>
  );
}
