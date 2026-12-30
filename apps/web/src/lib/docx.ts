import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

// Word documents (Day 31). A .docx is a zip of XML parts, and
// word/document.xml holds the text: paragraphs (w:p) hold runs (w:r), and
// runs hold the text (w:t). A tracked insertion wraps its runs in w:ins,
// and a deletion wraps them in w:del, its text in w:delText. A converter
// that renders the document as it would print accepts or rejects the
// changes, and a contract's reviewer needs both sides, so WorkBot reads the
// XML itself. Only word/document.xml is read: headers, footers, footnotes
// and comments live in parts of their own, which a contract that keeps
// terms there would need read too.

export class NotAWordDocument extends Error {
  constructor(message = "The file isn't a Word document WorkBot can read.") {
    super(message);
    this.name = "NotAWordDocument";
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (!name.startsWith("#")) return ENTITIES[name] ?? whole;
    const code =
      name[1].toLowerCase() === "x"
        ? Number.parseInt(name.slice(2), 16)
        : Number(name.slice(1));
    return Number.isFinite(code) && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : whole;
  });

function documentXml(bytes: Uint8Array): string {
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(bytes, {
      filter: (file) => file.name === "word/document.xml",
    });
  } catch {
    throw new NotAWordDocument();
  }
  const xml = parts["word/document.xml"];
  if (!xml) throw new NotAWordDocument();
  const text = strFromU8(xml);
  // A document part with no Word body is no Word document.
  if (!/<w:body[\s>]/.test(text) || !/<\/w:body>/.test(text)) {
    throw new NotAWordDocument();
  }
  return text;
}

// The document's text in one pass over its XML: a paragraph to a line, a
// table's cells apart with a bar, an insertion as [+60+] and a deletion as
// [-30-], each in its place in the sentence.
export function docxText(bytes: Uint8Array): string {
  const xml = documentXml(bytes);
  const lines: string[] = [];
  let line = "";
  // Inside a table's cell, a run, and a run's text.
  let cells = 0;
  let runs = 0;
  let text = 0;
  for (const [, closing, name, empty, characters] of xml.matchAll(
    /<(\/?)([\w:.-]+)[^>]*?(\/?)>|([^<]+)/g,
  )) {
    if (characters !== undefined) {
      if (text > 0) line += decode(characters);
      continue;
    }
    if (empty) {
      // A tab or a break in a run; w:tab also sets a paragraph's tab stops.
      if (runs > 0 && name === "w:tab") line += "\t";
      if (runs > 0 && (name === "w:br" || name === "w:cr")) {
        line += cells > 0 ? " " : "\n";
      }
      continue;
    }
    const opening = !closing;
    switch (name) {
      case "w:r":
        runs += opening ? 1 : -1;
        break;
      case "w:t":
      case "w:delText":
        text += opening ? 1 : -1;
        break;
      case "w:ins":
        line += opening ? "[+" : "+]";
        break;
      case "w:del":
        line += opening ? "[-" : "-]";
        break;
      case "w:tc":
        if (opening) cells += 1;
        else {
          cells -= 1;
          line = `${line.trimEnd()} | `;
        }
        break;
      case "w:tr":
        if (!opening && cells === 0) {
          lines.push(line.replace(/\s*\|\s*$/, ""));
          line = "";
        }
        break;
      case "w:p":
        if (!opening) {
          if (cells > 0) line += " ";
          else {
            lines.push(line);
            line = "";
          }
        }
        break;
    }
  }
  if (line) lines.push(line);
  const result = lines
    .map((each) => each.replace(/\[\+\+\]|\[--\]/g, "").trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!result) throw new NotAWordDocument("The Word document has no text.");
  return result;
}

// A paragraph, or a table as its rows of cells.
export type Block = string | readonly (readonly string[])[];

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
const RELATIONSHIPS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;

// A minimal Word document from blocks written in docxText's notation, its
// changes made by author, for the tests' and the measurement's files. It
// builds a document from nothing; filling a customer's own template, its
// styles kept and its placeholders replaced, is the production version.
export function docxFrom(
  blocks: readonly Block[],
  author = "WorkBot",
  date = "2026-12-30T00:00:00Z",
): Uint8Array<ArrayBuffer> {
  let id = 0;
  const runsOf = (text: string) =>
    text
      .split(/(\[\+[\s\S]*?\+\]|\[-[\s\S]*?-\])/)
      .filter(Boolean)
      .map((part) => {
        const marked = /^\[([+-])([\s\S]*)\1\]$/.exec(part);
        if (!marked) {
          return `<w:r><w:t xml:space="preserve">${escape(part)}</w:t></w:r>`;
        }
        id += 1;
        const by = `w:id="${id}" w:author="${escape(author)}" w:date="${date}"`;
        return marked[1] === "+"
          ? `<w:ins ${by}><w:r><w:t xml:space="preserve">${escape(marked[2])}</w:t></w:r></w:ins>`
          : `<w:del ${by}><w:r><w:delText xml:space="preserve">${escape(marked[2])}</w:delText></w:r></w:del>`;
      })
      .join("");
  const paragraph = (text: string) => `<w:p>${runsOf(text)}</w:p>`;
  const body = blocks
    .map((block) =>
      typeof block === "string"
        ? paragraph(block)
        : `<w:tbl>${block
            .map(
              (row) =>
                `<w:tr>${row.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join("")}</w:tr>`,
            )
            .join("")}</w:tbl>`,
    )
    .join("");
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
  return new Uint8Array(
    zipSync({
      "[Content_Types].xml": strToU8(CONTENT_TYPES),
      "_rels/.rels": strToU8(RELATIONSHIPS),
      "word/document.xml": strToU8(document),
    }),
  );
}
