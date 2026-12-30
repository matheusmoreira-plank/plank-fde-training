import { Guarded } from "@/lib/guard";
import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import { PromptSplit } from "@/components/organisms/prompt-split";
import { PromptVersionForm } from "@/components/organisms/prompt-version-form";
import { addPromptVersion, saveSplit } from "@/app/admin/prompts/actions";
import { SYSTEM_PROMPT_NAME } from "@/lib/prompt-model";
import { seedPrompt, versions } from "@/lib/prompts";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

export const metadata: Metadata = { title: "Prompts" };

function PromptsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Prompts</h1>
        <p className="text-sm text-muted-foreground">
          The chat&apos;s system prompt, {SYSTEM_PROMPT_NAME}, in versions. Each
          visitor gets one by their bucket, so the same person keeps the same
          version, and the traces compare them. A new version starts with no
          traffic; to roll back, give the old one 100%.
        </p>
      </div>
      {/* The versions change with each save, so they render at request time
          and the static shell holds the fallback. */}
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the prompt…</p>}
      >
        <Prompts />
      </Suspense>
    </>
  );
}

async function Prompts() {
  // Request time first: the build prerenders the shell, and must neither
  // open the database nor write to it.
  await io();
  // Version 1 comes from the code on first use, here or in the chat, so
  // there is always one to split from.
  await seedPrompt(SYSTEM_PROMPT_NAME, SYSTEM_PROMPT);
  const all = await versions(SYSTEM_PROMPT_NAME);
  return (
    <>
      <section aria-labelledby="split" className="flex flex-col gap-3">
        <h2 id="split" className="font-medium">
          Versions and their traffic
        </h2>
        <PromptSplit action={saveSplit} versions={all} />
      </section>
      <section aria-labelledby="new-version" className="flex flex-col gap-3">
        <h2 id="new-version" className="font-medium">
          New version
        </h2>
        <PromptVersionForm
          action={addPromptVersion}
          latest={all.at(-1)?.text ?? SYSTEM_PROMPT}
        />
      </section>
    </>
  );
}

// Only for a admin or above, signed in (src/lib/guard.tsx).
export default function GuardedPromptsPage() {
  return (
    <Suspense
      fallback={
        <p className="text-sm text-muted-foreground">
          Checking who is signed in…
        </p>
      }
    >
      <Guarded role="admin" path="/admin/prompts">
        <PromptsPage />
      </Guarded>
    </Suspense>
  );
}
