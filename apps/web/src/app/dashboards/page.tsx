import type { Metadata } from "next";
import { Generator } from "@/components/organisms/generator";

export const metadata: Metadata = {
  title: "Dashboards",
};

// Pages generated from a description, on the live requests. The page itself
// prerenders as static: the generator runs in the browser and asks
// /api/generate for each page.
export default function DashboardsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboards</h1>
        <p className="text-muted-foreground">
          Describe a dashboard, a form or a timeline, and WorkBot builds it from
          the live requests, with only the components it has.
        </p>
      </div>
      <Generator />
    </main>
  );
}
