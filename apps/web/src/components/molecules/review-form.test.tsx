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
        round={1}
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
      <ReviewForm action={answer} id={id} round={1} fields={[field({})]} />,
    );

    expect(html).toMatch(
      /<button(?=[^>]*type="submit")(?=[^>]*name="decision")(?=[^>]*value="approve")[^>]*>Approve<\/button>/,
    );
    expect(html).toMatch(
      /<button(?=[^>]*name="decision")(?=[^>]*value="reject")[^>]*>Reject<\/button>/,
    );
  });

  test("writes a list or a group of fields out as JSON to correct", () => {
    const html = renderToStaticMarkup(
      <ReviewForm
        action={answer}
        id={id}
        round={1}
        fields={[
          field({
            field: "lines",
            label: "Lines",
            input: "json",
            value: '[\n  {\n    "amount": 850\n  }\n]',
          }),
        ]}
      />,
    );

    expect(html).toMatch(
      /<textarea(?=[^>]*name="field\.lines")(?=[^>]*rows="5")[^>]*>\[\n {2}\{\n {4}&quot;amount&quot;: 850/,
    );
  });

  test("puts text with line breaks in a text box", () => {
    const html = renderToStaticMarkup(
      <ReviewForm
        action={answer}
        id={id}
        round={1}
        fields={[
          field({
            field: "terms",
            label: "Terms",
            input: "text",
            value: "Net 30.\nLate payments: 1.5% a month.",
            optional: true,
          }),
        ]}
      />,
    );

    expect(html).toMatch(
      /<textarea(?=[^>]*name="field\.terms")[^>]*>Net 30\.\nLate payments/,
    );
  });
});
