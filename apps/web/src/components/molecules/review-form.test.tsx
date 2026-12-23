import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { ReviewForm } from "@/components/molecules/review-form";
import type { ReviewField } from "@/lib/corrections";

const answer = async () => ({});
const id = "4e63b3d1-027c-4c2b-891a-fd3c1e69ea6c";

const field = (overrides: Partial<ReviewField>): ReviewField => ({
  field: "total",
  label: "Total",
  input: "number",
  value: "1551.35",
  options: [],
  optional: false,
  ...overrides,
});

describe("ReviewForm", () => {
  test("shows each doubtful field as an input with what WorkBot read", () => {
    const html = renderToStaticMarkup(
      <ReviewForm
        action={answer}
        id={id}
        fields={[
          field({}),
          field({
            field: "due",
            label: "Due",
            input: "text",
            value: "",
            optional: true,
          }),
          field({
            field: "paid",
            label: "Paid",
            input: "yes-no",
            value: "false",
          }),
        ]}
      />,
    );

    expect(html).toContain(`<input type="hidden" name="id" value="${id}"/>`);
    expect(html).toMatch(
      /<input(?=[^>]*name="field\.total")(?=[^>]*value="1551\.35")(?=[^>]*inputMode="decimal")[^>]*>/,
    );
    expect(html).toMatch(
      /<input(?=[^>]*name="field\.due")(?=[^>]*placeholder="Not stated")[^>]*>/,
    );
    expect(html).toMatch(/<select[^>]*name="field\.paid"/);
    expect(html).toMatch(
      /<option(?=[^>]*value="false")(?=[^>]*selected="")[^>]*>No<\/option>/,
    );
    expect(html).toMatch(/<label[^>]*for="[^"]*-total"[^>]*>Total<\/label>/);
  });

  test("approves or rejects through the decision button", () => {
    const html = renderToStaticMarkup(
      <ReviewForm action={answer} id={id} fields={[field({})]} />,
    );

    expect(html).toMatch(
      /<button(?=[^>]*type="submit")(?=[^>]*name="decision")(?=[^>]*value="approve")[^>]*>Approve<\/button>/,
    );
    expect(html).toMatch(
      /<button(?=[^>]*name="decision")(?=[^>]*value="reject")[^>]*>Reject<\/button>/,
    );
  });

  test("shows a list or a group of fields without an input", () => {
    const html = renderToStaticMarkup(
      <ReviewForm
        action={answer}
        id={id}
        fields={[
          field({
            field: "lines",
            label: "Lines",
            input: "fixed",
            value: '[{"amount":850}]',
          }),
        ]}
      />,
    );

    expect(html).not.toContain('name="field.lines"');
    expect(html).toContain("correct it on the request once it is filed");
  });
});
