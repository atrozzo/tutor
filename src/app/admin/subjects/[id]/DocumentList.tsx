import Link from "next/link";
import { deleteDocumentAction, retryExtractionAction } from "@/app/actions/documents";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import type { DocumentRow } from "@/db/schema";
import { formatBytes, formatDate } from "@/lib/format";

const KIND_LABEL: Record<DocumentRow["kind"], string> = { pdf: "PDF", docx: "Word", txt: "Text", md: "Markdown" };

const smallButton =
  "rounded-md border border-black/20 dark:border-white/25 px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10";

export function DocumentList({ documents }: { documents: DocumentRow[] }) {
  if (documents.length === 0) {
    return <p className="opacity-70">No files yet. Upload the program, syllabus or study notes for this subject.</p>;
  }
  const anyPending = documents.some((d) => d.extractionStatus === "pending");

  return (
    <>
      <RefreshWhilePending active={anyPending} />
      <ul className="space-y-2" aria-label="Uploaded files">
        {documents.map((d) => (
          <li key={d.id} className="space-y-2 rounded-lg border border-black/15 dark:border-white/20 px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium break-all">{d.originalName}</p>
                <p className="text-sm opacity-70">
                  {KIND_LABEL[d.kind]} · {formatBytes(d.sizeBytes)} · {formatDate(d.uploadedAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(d.extractionStatus === "done" || d.extractionStatus === "needs_ocr") && (
                  <Link href={`/admin/documents/${d.id}`} aria-label={`Preview text of ${d.originalName}`} className={smallButton}>
                    Preview text
                  </Link>
                )}
                {d.extractionStatus === "failed" && (
                  <form action={retryExtractionAction}>
                    <input type="hidden" name="id" value={d.id} />
                    <button type="submit" aria-label={`Try reading ${d.originalName} again`} className={smallButton}>
                      Try again
                    </button>
                  </form>
                )}
                <form action={deleteDocumentAction}>
                  <input type="hidden" name="id" value={d.id} />
                  <button
                    type="submit"
                    aria-label={`Delete ${d.originalName}`}
                    className="rounded-md border border-red-600/40 px-3 py-1.5 text-sm text-red-700 dark:text-red-400 hover:bg-red-600/10"
                  >
                    Delete
                  </button>
                </form>
              </div>
            </div>
            <ExtractionStatusLine doc={d} />
          </li>
        ))}
      </ul>
    </>
  );
}

function ExtractionStatusLine({ doc: d }: { doc: DocumentRow }) {
  const pages = d.pageCount ? `${d.pageCount} page${d.pageCount === 1 ? "" : "s"} · ` : "";
  const chars = `${(d.charCount ?? 0).toLocaleString("en-IE")} characters`;
  switch (d.extractionStatus) {
    case "pending":
      return <p className="text-sm opacity-70" role="status">Reading the text…</p>;
    case "done":
      return (
        <p className="text-sm text-green-700 dark:text-green-400">
          Text ready · {pages}
          {chars}
        </p>
      );
    case "needs_ocr":
      return (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          Scanned, needs OCR: little or no text found ({pages}
          {chars}). The tutor can&apos;t use this file yet. Upload a text version if you have one.
        </p>
      );
    case "failed":
      return (
        <p className="text-sm text-red-700 dark:text-red-400">
          Couldn&apos;t read the text: {d.extractionError ?? "unknown problem"}
        </p>
      );
  }
}
