import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PolicyArticle } from "@/components/organisms/policy-article";
import { getPolicy, listPolicies } from "@/lib/policies";

// Every policy prerenders at build time. Without this, the first request for
// any other slug would stream the fallback shell with a 200 before notFound()
// runs; with it, that request waits for the whole page and gets a real 404.
export const ensureStatic = "navigation";

export async function generateStaticParams() {
  const policies = await listPolicies();
  return policies.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({
  params,
}: PageProps<"/policies/[slug]">): Promise<Metadata> {
  const policy = await getPolicy((await params).slug);
  if (!policy) notFound();
  return { title: policy.title, description: policy.summary };
}

export default async function PolicyPage({
  params,
}: PageProps<"/policies/[slug]">) {
  const policy = await getPolicy((await params).slug);
  if (!policy) notFound();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 py-16">
      <PolicyArticle policy={policy} />
    </main>
  );
}
