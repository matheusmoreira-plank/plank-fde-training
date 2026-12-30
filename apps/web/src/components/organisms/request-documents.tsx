import { DocumentFields } from "@/components/molecules/document-fields";
import { FiledAt } from "@/components/molecules/filed-at";
import {
  DOCUMENT_KIND_LABELS,
  PATH_LABELS,
  type StoredDocument,
} from "@/lib/document-model";

// The request page's Documents section: each document the request was filed
// from, with its kind, when WorkBot read it, and its record field by field,
// the doubtful fields marked Check, and whether the model read it from its
// text or from the file itself.
export function RequestDocuments({
  documents,
}: {
  documents: readonly StoredDocument[];
}) {
  return (
    <section
      aria-labelledby="documents"
      className="flex flex-col gap-4 border-t pt-6"
    >
      <h2 id="documents" className="text-lg font-semibold tracking-tight">
        Documents
      </h2>
      <ul className="flex flex-col gap-6">
        {documents.map((document) => (
          <li key={document.id} className="flex flex-col gap-3">
            <div>
              <h3 className="font-medium break-words">
                {DOCUMENT_KIND_LABELS[document.type]}: {document.name}
              </h3>
              <p className="text-sm text-muted-foreground">
                Read <FiledAt createdAt={document.createdAt} /> UTC
                {document.path && `, ${PATH_LABELS[document.path]}`} ·{" "}
                {document.review.length === 0
                  ? "nothing to check"
                  : `${document.review.length} ${document.review.length === 1 ? "field" : "fields"} to check`}
              </p>
            </div>
            <DocumentFields document={document} />
          </li>
        ))}
      </ul>
    </section>
  );
}
