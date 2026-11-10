import { deleteDocumentAction } from "@/app/actions/documents";
import type { DocumentRow } from "@/db/schema";
import { formatBytes, formatDate } from "@/lib/format";

const KIND_LABEL: Record<DocumentRow["kind"], string> = { pdf: "PDF", docx: "Word", txt: "Text", md: "Markdown" };

export function DocumentList({ documents }: { documents: DocumentRow[] }) {
  if (documents.length === 0) {
    return <p className="opacity-70">No files yet. Upload the program, syllabus or study notes for this subject.</p>;
  }
  return (
    <ul className="space-y-2" aria-label="Uploaded files">
      {documents.map((d) => (
        <li
          key={d.id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-black/15 dark:border-white/20 px-4 py-3"
        >
          <div className="min-w-0">
            <p className="font-medium break-all">{d.originalName}</p>
            <p className="text-sm opacity-70">
              {KIND_LABEL[d.kind]} · {formatBytes(d.sizeBytes)} · {formatDate(d.uploadedAt)}
            </p>
          </div>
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
        </li>
      ))}
    </ul>
  );
}
