import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { FileUpload, uploadProblem } from "@/components/molecules/file-upload";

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

  test("takes several files when multiple", () => {
    const html = renderToStaticMarkup(
      <FileUpload
        action={read}
        name="documents"
        accept=".pdf"
        label="Upload documents"
        busy="Uploading…"
        limitBytes={4_000_000}
        multiple
        maxFiles={10}
      />,
    );

    expect(html).toMatch(/<input(?=[^>]*name="documents")(?=[^>]*multiple="")/);
  });
});

describe("uploadProblem", () => {
  const limits = { limitBytes: 4_000_000, maxFiles: 10 };

  test("passes files within the limits", () => {
    expect(
      uploadProblem([{ name: "a.pdf", size: 3_000_000 }], limits),
    ).toBeNull();
  });

  test("turns down a file over the limit, or a batch over it together", () => {
    expect(uploadProblem([{ name: "big.pdf", size: 5_000_000 }], limits)).toBe(
      "big.pdf is 5.0 MB; WorkBot reads files up to 4.0 MB here.",
    );
    expect(
      uploadProblem(
        [
          { name: "a.pdf", size: 2_500_000 },
          { name: "b.pdf", size: 2_500_000 },
        ],
        limits,
      ),
    ).toBe(
      "These 2 files are 5.0 MB together; WorkBot reads up to 4.0 MB at once here.",
    );
  });

  test("turns down more files than it takes at once", () => {
    const files = Array.from({ length: 11 }, (_, index) => ({
      name: `${index}.pdf`,
      size: 1,
    }));

    expect(uploadProblem(files, limits)).toBe(
      "Choose up to 10 files at once; these are 11.",
    );
  });
});
