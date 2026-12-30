import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminNav } from "@/components/organisms/admin-nav";
import { currentUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: { template: "%s · Admin | WorkBot", default: "Admin | WorkBot" },
};

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-10 sm:flex-row sm:gap-8">
      <aside className="sm:w-36 sm:shrink-0">
        <Suspense fallback={<AdminNav />}>
          <CallersNav />
        </Suspense>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-6">{children}</main>
    </div>
  );
}

// The navigation for the signed-in caller's role.
async function CallersNav() {
  const user = await currentUser();
  return <AdminNav role={user?.role ?? "viewer"} />;
}
