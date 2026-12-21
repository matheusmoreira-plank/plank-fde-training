import { readdirSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import PoliciesPage from "@/app/policies/page";
import { isPolicyFile } from "@/lib/policies";

// One row per policy file, so adding a policy needs no test change.
const policyFiles = readdirSync(
  path.join(process.cwd(), "content", "knowledge", "policies"),
).filter(isPolicyFile);

// cacheLife only works inside a Next.js cache scope, so it does nothing here.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  cacheLife: () => {},
}));

test("lists every policy in a table under a one-line intro", async () => {
  const html = renderToStaticMarkup(await PoliciesPage());

  expect(html).toContain("The rules we work by");
  expect(html.indexOf("The rules we work by")).toBeLessThan(
    html.indexOf("<table"),
  );
  expect(html).toMatch(/<th[^>]*>Policy<\/th><th[^>]*>Owner<\/th>/);
  expect(html.match(/href="\/policies\/[a-z0-9-]+"/g)).toHaveLength(
    policyFiles.length,
  );
  expect(html).toMatch(
    /href="\/policies\/expense-reimbursement"[^>]*>Expense reimbursement<\/a>/,
  );
  expect(html).toContain('dateTime="2026-11-18"');
});
