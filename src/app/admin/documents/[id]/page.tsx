import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { getDocument } from "@/lib/documents";
import { getDocumentText } from "@/lib/extraction";
import { formatBytes } from "@/lib/format";
import { getSubject } from "@/lib/subjects";

/** Show at most this much text in the page; the full text is still stored and used. */
const PREVIEW_CHARS = 100_000;

export default function DocumentPreviewPage(props: PageProps<"/admin/documents/[id]">) {
  return (
    <PageFrame title="Extracted text">
      <Suspense fallback={<Loading />}>
        <Preview params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function Preview({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("parent");
  const id = Number((await params).id);
  const doc = Number.isInteger(id) ? getDocument(db(), id) : undefined;
  if (!doc) notFound();
  const subject = getSubject(db(), doc.subjectId);
  const text = getDocumentText(db(), doc.id);
  const truncated = text !== null && text.length > PREVIEW_CHARS;

  return (
    <div className="space-y-4">
      <Link href={`/admin/subjects/${doc.subjectId}`} className="inline-block underline">
        ← Back to {subject?.name ?? "the subject"}
      </Link>
      <div>
        <h2 className="text-xl font-semibold break-all">{doc.originalName}</h2>
        <p className="text-sm opacity-70">
          {formatBytes(doc.sizeBytes)}
          {doc.pageCount ? ` · ${doc.pageCount} pages` : ""}
          {doc.charCount !== null ? ` · ${doc.charCount.toLocaleString("en-IE")} characters` : ""}
        </p>
      </div>

      {doc.extractionStatus === "needs_ocr" && (
        <p className="rounded-lg bg-amber-500/10 px-4 py-3 text-amber-800 dark:text-amber-300">
          Little or no text was found. This looks like a scanned document, so the tutor can&apos;t use it yet.
        </p>
      )}

      {text === null || text.length === 0 ? (
        <p className="opacity-70">No text available for this file.</p>
      ) : (
        <>
          <pre
            aria-label="Extracted text"
            className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-black/15 dark:border-white/20 p-4 font-mono text-sm"
          >
            {truncated ? text.slice(0, PREVIEW_CHARS) : text}
          </pre>
          {truncated && (
            <p className="text-sm opacity-70">
              Showing the first {PREVIEW_CHARS.toLocaleString("en-IE")} characters. The tutor uses the full text.
            </p>
          )}
        </>
      )}
    </div>
  );
}
