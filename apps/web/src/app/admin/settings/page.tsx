import { Guarded } from "@/lib/guard";
import { Suspense } from "react";
import type { Metadata } from "next";
import { SettingsCard } from "@/components/organisms/settings-card";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  title: "Settings",
};

function SettingsPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="max-w-md">
        <SettingsCard environment={config.environment} commit={config.commit} />
      </div>
    </>
  );
}

// Only for a admin or above, signed in (src/lib/guard.tsx).
export default function GuardedSettingsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="admin" path="/admin/settings">
        <SettingsPage />
      </Guarded>
    </Suspense>
  );
}
