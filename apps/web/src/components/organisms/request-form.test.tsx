import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import {
  RequestForm,
  type RequestFormState,
} from "@/components/organisms/request-form";

const noop = async (state: RequestFormState) => state;

test("renders the fields, with the selects filled from the options", () => {
  const html = renderToStaticMarkup(
    <RequestForm
      action={noop}
      teams={[
        { value: "finance", label: "Finance" },
        { value: "it", label: "IT" },
      ]}
      priorities={[
        { value: "low", label: "Low" },
        { value: "normal", label: "Normal" },
      ]}
    />,
  );

  expect(html).toContain('name="title"');
  expect(html).toContain('name="details"');
  expect(html).toMatch(/<select[^>]*name="team"/);
  // Lookaheads, so the order of the option's attributes doesn't matter.
  expect(html).toMatch(/<option(?=[^>]*value="it")[^>]*>IT<\/option>/);
  expect(html).toMatch(
    /<option(?=[^>]*value="normal")(?=[^>]*selected="")[^>]*>Normal<\/option>/,
  );
  expect(html).toContain("File request");
});
