import type { Metadata } from "next";
import { Suspense } from "react";
import { SignInForm } from "@/components/organisms/sign-in-form";
import { signIn } from "@/app/sign-in/actions";
import { safeNext } from "@/lib/auth-model";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="text-sm text-muted-foreground">
        Paste the key an admin gave you. WorkBot keeps you signed in on this
        browser for 7 days.
      </p>
      <Suspense fallback={null}>
        <Form searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Form({
  searchParams,
}: {
  searchParams: PageProps<"/sign-in">["searchParams"];
}) {
  const { next } = await searchParams;
  return (
    <SignInForm
      action={signIn}
      next={safeNext(typeof next === "string" ? next : null)}
    />
  );
}
