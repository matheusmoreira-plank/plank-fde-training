import type { Metadata } from "next";
import { AdminNav } from "@/components/organisms/admin-nav";

export const metadata: Metadata = {
  title: { template: "%s · Admin | WorkBot", default: "Admin | WorkBot" },
};

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-10 sm:flex-row sm:gap-8">
      <aside className="sm:w-36 sm:shrink-0">
        <AdminNav />
      </aside>
      <main className="flex min-w-0 flex-1 flex-col gap-6">{children}</main>
    </div>
  );
}
