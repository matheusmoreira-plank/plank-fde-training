import type { Metadata } from "next";
import { SettingsCard } from "@/components/organisms/settings-card";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-6 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <SettingsCard environment={config.environment} commit={config.commit} />
    </main>
  );
}
