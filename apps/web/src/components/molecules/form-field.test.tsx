import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FormField } from "@/components/molecules/form-field";

function render(errors?: string[]) {
  return renderToStaticMarkup(
    <FormField id="title" label="Title" errors={errors}>
      <input id="title" name="title" />
    </FormField>,
  );
}

describe("FormField", () => {
  it("points the label at the control's id", () => {
    expect(render()).toMatch(/<label[^>]*for="title"/);
  });

  it("announces the errors in one alert", () => {
    const html = render(["Enter a title.", "Use 3 characters."]);
    expect(html).toMatch(/<p[^>]*id="title-error"[^>]*>/);
    expect(html).toMatch(
      /<p[^>]*role="alert"[^>]*>Enter a title\. Use 3 characters\./,
    );
  });

  it("renders no error element without errors", () => {
    expect(render([])).not.toContain("-error");
    expect(render()).not.toContain("-error");
  });
});
