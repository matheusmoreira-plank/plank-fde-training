import { unzipSync } from "fflate";

// What a file is, from its bytes (Day 31). A file's name and the type its
// sender declares can both be wrong, so every upload reads the bytes
// instead: the signature a format opens with for a PDF and the images, and
// for a zip, the names of its parts, read from its directory without
// unpacking them. A .docx holds word/document.xml and a .xlsx
// xl/workbook.xml. A file that opens as a zip but isn't one is no format.

export const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const FORMATS = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/webp": "WebP",
  [DOCX]: "Word (.docx)",
  [XLSX]: "Excel (.xlsx)",
} as const;
export type Format = keyof typeof FORMATS;

// The files a document is read from: the formats the model reads itself,
// and Word, which WorkBot reads as text. A workbook goes to /admin/sheets.
export const FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  DOCX,
] as const;
export type FileType = (typeof FILE_TYPES)[number];

// What the inbox keeps (Day 33): a file, or text pasted into the documents
// API, or a page's address, which the workflow reads.
export const PASTED_TEXT = "text/plain";
export const PAGE_ADDRESS = "text/uri-list";
export const INBOX_TYPES = [...FILE_TYPES, PASTED_TEXT, PAGE_ADDRESS] as const;
export type InboxType = (typeof INBOX_TYPES)[number];

export function isFileType(type: string): type is FileType {
  return (FILE_TYPES as readonly string[]).includes(type);
}

// The formats a document upload accepts, in words, for its refusal.
const labels = FILE_TYPES.map((type) => FORMATS[type]);
export const ACCEPTED = `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;

const opens = (bytes: Uint8Array, signature: readonly number[], at = 0) =>
  bytes.length >= at + signature.length &&
  signature.every((byte, index) => bytes[at + index] === byte);

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

// The names of a zip's parts, or undefined for bytes that don't read as
// one. The filter skips every part, so none is unpacked.
export function zipParts(bytes: Uint8Array): string[] | undefined {
  const names: string[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        names.push(file.name);
        return false;
      },
    });
  } catch {
    return undefined;
  }
  return names;
}

export function formatOf(bytes: Uint8Array): Format | undefined {
  if (opens(bytes, ascii("%PDF-"))) return "application/pdf";
  if (opens(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  if (opens(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (opens(bytes, ascii("RIFF")) && opens(bytes, ascii("WEBP"), 8)) {
    return "image/webp";
  }
  if (opens(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const parts = zipParts(bytes);
    if (parts?.includes("word/document.xml")) return DOCX;
    if (parts?.includes("xl/workbook.xml")) return XLSX;
  }
  return undefined;
}

// The document type of an upload, or the sentence that turns it down.
export function documentTypeOf(
  bytes: Uint8Array,
  name: string,
): { type: FileType } | { error: string } {
  const format = formatOf(bytes);
  if (format && isFileType(format)) return { type: format };
  return {
    error:
      format === XLSX
        ? `${name} is a spreadsheet: upload it on /admin/sheets, where WorkBot answers questions about it.`
        : `${name} isn't a format WorkBot reads: ${ACCEPTED}.`,
  };
}
