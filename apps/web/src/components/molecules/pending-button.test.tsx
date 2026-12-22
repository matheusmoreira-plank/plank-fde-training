import { useFormStatus } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { PendingButton } from "@/components/molecules/pending-button";

// A static render has no form submission, so the form's status is mocked.
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  useFormStatus: vi.fn(),
}));

function status(pending: boolean): ReturnType<typeof useFormStatus> {
  return pending
    ? {
        pending: true,
        data: new FormData(),
        method: "post",
        action: async () => {},
      }
    : { pending: false, data: null, method: null, action: null };
}

beforeEach(() => {
  vi.mocked(useFormStatus).mockReturnValue(status(false));
});

describe("PendingButton", () => {
  test("shows its label, enabled, until its form submits", () => {
    const html = renderToStaticMarkup(
      <PendingButton type="submit" busy="Investigating…">
        Investigate
      </PendingButton>,
    );

    expect(html).toMatch(/<button[^>]*type="submit"/);
    expect(html).not.toContain('disabled=""');
    expect(html).toContain(">Investigate</button>");
  });

  test("is disabled with a spinner and its busy label while the action runs", () => {
    vi.mocked(useFormStatus).mockReturnValue(status(true));

    const html = renderToStaticMarkup(
      <PendingButton type="button" busy="Reading the recording…">
        Attach a recording
      </PendingButton>,
    );

    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("animate-spin");
    expect(html).toContain("Reading the recording…");
    expect(html).not.toContain("Attach a recording");
  });

  test("stays disabled when it is disabled anyway", () => {
    const html = renderToStaticMarkup(
      <PendingButton busy="Asking…" disabled>
        Ask
      </PendingButton>,
    );

    expect(html).toMatch(/<button[^>]*disabled=""/);
  });
});
