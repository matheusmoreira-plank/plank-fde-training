import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { ActionButton } from "@/components/molecules/action-button";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

test("renders a submit button with its label and nothing to say yet", () => {
  const html = renderToStaticMarkup(
    <ActionButton
      action={async () => ({})}
      label="Run the reminders now"
      busy="Starting…"
    />,
  );

  expect(html).toMatch(
    /<form[^>]*><button[^>]*type="submit"[^>]*>Run the reminders now<\/button>/,
  );
  expect(html).not.toContain('role="alert"');
  expect(html).not.toContain('role="status"');
});
