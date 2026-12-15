import type { Metadata } from "next";
import { SettingsCard } from "@/components/organisms/settings-card";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <div className="max-w-md">
        <SettingsCard environment={config.environment} commit={config.commit} />
      </div>
    </>
  );
}
