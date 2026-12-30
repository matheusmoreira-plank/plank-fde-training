import type { Metadata } from "next";
import { VoiceLine } from "@/components/organisms/voice-line";
import { config } from "@/lib/config";

export const metadata: Metadata = {
  title: "Voice line",
};

// The voice line prerenders whole: the call runs in the browser, and each
// of WorkBot's lines comes from /api/voice.
export default function VoicePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">Call WorkBot</h1>
        <p className="max-w-prose text-muted-foreground">
          Say what&apos;s broken or what you need. WorkBot asks a question or
          two, then files a request for the team that owns it. It works best in
          Chrome; you can cut in while it speaks, or type instead.
        </p>
      </div>
      {/* With a realtime server, the team can follow the call and say
          something into it (/admin/calls). */}
      <VoiceLine realtimeUrl={config.realtime.url} />
    </main>
  );
}
