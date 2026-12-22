import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { FileUpload } from "@/components/molecules/file-upload";

const read = async () => ({});

describe("FileUpload", () => {
  test("renders a button over a hidden file input with the field's name and the files it takes", () => {
    const html = renderToStaticMarkup(
      <FileUpload
        action={read}
        name="document"
        accept=".pdf,image/png,image/jpeg,image/webp"
        label="File it from a document"
        busy="Reading the document…"
        limitBytes={4_000_000}
      />,
    );

    expect(html).toMatch(
      /<input(?=[^>]*type="file")(?=[^>]*name="document")(?=[^>]*accept="\.pdf,image\/png,image\/jpeg,image\/webp")(?=[^>]*hidden="")[^>]*>/,
    );
    expect(html).toMatch(
      /<button[^>]*type="button"[^>]*>File it from a document<\/button>/,
    );
    expect(html).not.toContain('role="alert"');
  });
});
