# Documents and spreadsheets: each format's path to the model

Day 31. Customers send PDFs, some typed and some photographs of paper,
contracts as Word files with tracked changes, and exports as spreadsheets
far too large for a prompt. WorkBot reads each format by its own path,
chosen from the file's bytes. A path is how a file reaches the model: as
its extracted text, or as the file itself. This note says what each path
costs and loses, and which one each format takes (D22 in
[`brain/architecture/decisions.md`](../brain/architecture/decisions.md)).

## The paths

| Format          | Detected by                                     | Path                                | Code                                              |
| --------------- | ----------------------------------------------- | ----------------------------------- | ------------------------------------------------- |
| PDF with text   | `%PDF-`, then at least 50 letters a page        | Its pages' text, labeled Page 1, 2… | `route` in `src/lib/extract.ts`, `src/lib/pdf.ts` |
| Scanned PDF     | `%PDF-`, under 50 letters a page, or unreadable | The file itself                     | `route`                                           |
| PNG, JPEG, WebP | Their signatures                                | The file itself                     | `route`                                           |
| Word (.docx)    | A zip holding `word/document.xml`               | Its text, tracked changes marked    | `docxText` in `src/lib/docx.ts`                   |
| Excel (.xlsx)   | A zip holding `xl/workbook.xml`                 | Never a prompt: DuckDB and SQL      | `src/lib/sheets.ts`, `src/lib/sandbox.ts`         |

A file's name and its declared type can both be wrong, so `formatOf`
(`src/lib/files.ts`) reads the bytes. For a zip it reads the names of the
parts from the archive's directory without unpacking them, and a file that
opens as a zip but isn't one is no format, a 400. Every upload path uses
it: the new request page, `POST /api/documents` and the inbox. A workbook
sent to them is turned down toward `/admin/sheets`.

- **The file path** sends the PDF or the image. Both providers give the
  model each page's text and an image of it, so the model sees the layout,
  and each page costs image tokens.
- **The text path** sends what pdf.js (through unpdf) reads from the text
  layer. It is cheaper, and it loses the layout: columns come back as
  lines, and a wrapped heading becomes 2 lines.
- **A scan** has no text layer, so `scanned` counts the letters and digits
  on each page: under 50 a page, on average, it goes as the file. A scan
  that carries an OCR text layer passes and goes as that text, which is as
  good as the OCR was.
- **Word** has no file path, since no model reads it. `docxText` reads the
  XML in one pass: paragraphs as lines, a table's cells apart with a bar,
  and a tracked insertion as `[+60+]` and a deletion as `[-30-]`, each in
  its place in the sentence. A converter that renders the document as it
  would print accepts or rejects the changes, and a contract's reviewer
  needs both sides. The contract schema's fields hold the contract with
  the changes accepted, and `changes` lists each one, which the request
  page shows underlined and struck through. A contract with changes has
  them among its fields to check.
- **A spreadsheet** is loaded, never prompted. `readSheet` takes the first
  worksheet's header as the first top row of distinct text, which passes
  over a merged title. A merged cell reads as its source and a formula as
  its result, and each column gets the one type every value parses as, or
  VARCHAR. A last row labeled Total leaves the data, and each of its
  figures is checked against its column's sum. Each question then loads
  the sheet into an in-memory DuckDB of its own. That database has no
  files, network or extensions, its configuration is locked and its memory
  is capped. The model, on the `analyze` route, runs one SELECT at a time,
  reads at most 50 rows, and is interrupted after 5 seconds. It is told
  the columns, their headers and 3 rows, never the table. The answer shows
  each query's SQL and rows, a refused one too.

A document's path is stored with it, and the request page says "read from
its text" or "read from the file itself".

## The measurement

`pnpm formats` runs 3 sets, on Haiku 5.5 (the extract and analyze tasks'
first model) and, for the sheet, on Opus 5.5 too. `--save <dir>` writes the
files it built, to upload by hand. The run of 30 Dec 2026:

| Set                | Path                        | Documents | Fields right | Routed right   | Input tokens per document | Output tokens per document | $ per document |
| ------------------ | --------------------------- | --------- | ------------ | -------------- | ------------------------- | -------------------------- | -------------- |
| Invoices, text PDF | as its text                 | 10        | 59 of 59     | 20 of 20 files | 1,993                     | 707                        | $0.0006        |
| Invoices, text PDF | as the file (forced)        | 10        | 59 of 59     |                | 3,587                     | 705                        | $0.0007        |
| Invoices, scan     | as the file                 | 10        | 59 of 59     |                | 3,298                     | 725                        | $0.0007        |
| Contracts, Word    | as its text, changes marked | 10        | 98 of 98     | 10 of 10       | 2,076                     | 881                        | $0.0006        |

- **The invoices** are the extraction set's 10, 2 of them added today
  (`invoice-9` with a two-column header, `invoice-10` in Portuguese).
  Chrome prints each one once with a text layer, and once as a grey,
  slightly crooked photograph printed to a PDF with no text. The router
  sent all 10 text PDFs as text and all 10 scans as the file. Every graded
  field came out right on every path. The text and the file disagreed
  only on `terms`, which isn't graded. On `invoice-6`, the text gave "Pay
  within 30 days of the date of this invoice" and the file "Please pay
  within…". On `invoice-10`, they differed by a final period. Each
  invoice is one page, and the file path sends about 1,600 more input
  tokens a page, almost twice the text path's, yet costs under a third
  more. At Haiku's prices, the record the
  model writes back, about 700 tokens, is most of the bill, and the gap
  grows with pages and with the model's price.
- **The contracts** are the 10 in `content/eval/contracts.json`, built as
  Word files with 1 to 4 tracked changes each (28 in all). Their title,
  each party, the dates, the notice, the governing law and every change
  came out right. The changes are scored in order, each with its exact
  text, and a change the record adds or repeats counts as wrong; there
  were none.
- **The export** is 50,000 seeded orders over every day of 2026
  (`src/lib/sales-export.ts`), with a merged title, a blank row and a
  totals row of formulas. It read in 517 ms, with both totals reconciled.
  Plain code over the same orders found each answer, and an answer counts
  only when it names what the code found and states its figure to the
  precision it is written in.

| Model            | Right  | Queries | $ per question |
| ---------------- | ------ | ------- | -------------- |
| claude-haiku-5-5 | 5 of 5 | 8       | $0.0005        |
| claude-opus-5-5  | 5 of 5 | 10      | $0.0243        |

The large model spent its extra queries checking the data: duplicates,
nulls, and revenue against quantity times price. Both checked the date
range a question named.

10 documents a type can show that a path is broken. They can't show a
2-point difference, as one wrong field in 59 is more than a point and a
half. The contracts are short and written for the test, and the export is
synthetic, so these runs prove that the paths work, not that extraction is
of production quality. That claim waits for the customer's real documents
in the sets.

## The decision

- **A PDF with a text layer goes as its text.** It lost nothing here, and
  it costs less as the pages and the model's price grow.
- **A scan or an image goes as the file**, which is the only path that
  sees it.
- **Word goes as its text, with its changes marked.**
- **A spreadsheet goes to SQL, on the small model.** It answered as well
  as the large one at a fiftieth of the cost, and the large one stays
  behind it on the route for a failed call.

## Not built

- **Splitting a document by page or region.** The router averages a
  document's pages, so a typed cover on top of scanned pages sends the
  whole file as text and loses the scans.
- **OCR as its own step.**
- **Older formats (.doc, .xls), CSV, and any worksheet but the first.**
- **Word's other parts.** Headers, footers, footnotes and comments aren't
  read, and neither are moved text and formatting changes. A contract that
  keeps terms in a footnote needs those parts read.
- **The model's cleaning plan for a sheet typed by hand**, one that stores
  dates as serial numbers or puts units in its header: today the types
  come from every value, in code.
- **Reading a long document in parts.** A document's own text goes whole
  up to 150,000 characters, about 40,000 tokens. A longer text PDF goes as
  the file, and a longer Word file is turned down with a 400, as cutting
  it could drop its changes. Reading it in bounded sections would take
  both.
- **Idempotency by content hash.** A document uploaded twice is read twice.
  Keying its record by the file's hash and the prompt's version would make
  a second run of the same file change nothing, and would let a reprocess
  after a prompt change touch only what changed.
- **Templates.** `docxFrom` builds the tests' Word files from nothing.
  Filling a customer's own template, keeping its styles and replacing its
  placeholders, is the output side's production version.
- **A cache of the loaded sheet.** Each question rebuilds its DuckDB from
  the stored file, which takes about a second for 50,000 rows against the
  model's several. A cache would save that second, but it would add
  eviction, and closing a database while a query runs.
