import { extractText } from "unpdf";

// A PDF's text layer, page by page, through pdf.js (unpdf's serverless
// build). A scan has no text layer, or almost none, so the letters and
// digits on its pages say which path it takes (route in src/lib/extract.ts).

// The text of each page. pdf.js takes over the buffer it is given, so it
// gets a copy and the caller keeps the file.
export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const { text } = await extractText(new Uint8Array(bytes), {
    mergePages: false,
  });
  return text;
}

// The fewest letters and digits a page averages to count as text. A
// heuristic: a sparse typed page can fall below it and go as the file,
// which costs more and loses nothing. 100 sent a short typed document down
// the scan path in the course's reference run.
export const SCAN_LETTERS = 50;

export function scanned(pages: readonly string[]): boolean {
  if (pages.length === 0) return true;
  const letters = pages.reduce(
    (sum, page) => sum + (page.match(/[\p{L}\p{N}]/gu)?.length ?? 0),
    0,
  );
  return letters / pages.length < SCAN_LETTERS;
}
