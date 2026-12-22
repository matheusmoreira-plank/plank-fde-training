import { useFormStatus } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { InvestigateButton } from "@/components/molecules/investigate-button";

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

describe("InvestigateButton", () => {
  test("submits the form, and offers to run again once there is a report", () => {
    const first = renderToStaticMarkup(<InvestigateButton />);
    const again = renderToStaticMarkup(<InvestigateButton again />);

    expect(first).toMatch(/<button[^>]*type="submit"/);
    expect(first).not.toContain('disabled=""');
    expect(first).toContain(">Investigate</button>");
    expect(again).toContain(">Investigate again</button>");
  });

  test("is disabled with a spinner and Investigating… while the run is on", () => {
    vi.mocked(useFormStatus).mockReturnValue(status(true));

    const html = renderToStaticMarkup(<InvestigateButton again />);

    expect(html).toMatch(/<button[^>]*disabled=""/);
    expect(html).toContain("animate-spin");
    expect(html).toContain("Investigating…");
    expect(html).not.toContain("Investigate again");
  });
});
