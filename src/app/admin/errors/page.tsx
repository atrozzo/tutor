import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { formatDateTime } from "@/lib/format";
import { recentErrors } from "@/lib/log";

const SOURCE_LABEL: Record<string, string> = {
  "chat.guard": "On-topic check",
  "chat.tutor": "Tutor reply",
  "quiz.generate": "Writing a quiz",
  "quiz.grade": "Marking a quiz",
  "topics.generate": "Planning topics",
  extraction: "Reading an uploaded file",
  summary: "Session notes",
  backup: "Backup",
};

function sourceLabel(source: string): string {
  if (SOURCE_LABEL[source]) return SOURCE_LABEL[source];
  if (source.startsWith("next.")) return `Page or server error (${source.slice(5)})`;
  return source;
}

/** Recent errors and warnings (S34): where, what kind, a short message and the request id. Never message content. */
export default function ErrorsPage() {
  return (
    <PageFrame title="Recent errors" wide>
      <Suspense fallback={<Loading />}>
        <Errors />
      </Suspense>
    </PageFrame>
  );
}

async function Errors() {
  await requireUser("parent");
  await connection();
  const errors = recentErrors(db());
  const names = new Map(listLoginProfiles(db()).map((p) => [p.id, p.displayName]));

  return (
    <div className="space-y-5">
      <Link href="/admin" className="inline-block underline">
        ← Parent area
      </Link>
      <p className="text-sm opacity-80">
        Problems the app ran into recently (newest first, up to 100 shown). Warnings are usually expected, such as a damaged upload or
        the monthly AI cap. The request id matches the app&apos;s logs (<code>docker compose logs tutor</code>). Messages your children
        wrote are never recorded here.
      </p>
      {errors.length === 0 ? (
        <p role="status">No errors recorded. 🎉</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Recent errors</caption>
            <thead>
              <tr className="border-b border-black/15 dark:border-white/20">
                <th scope="col" className="py-1.5 pr-3 font-medium">Time</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Level</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">Where</th>
                <th scope="col" className="py-1.5 pr-3 font-medium">What happened</th>
                <th scope="col" className="py-1.5 font-medium">Request id</th>
              </tr>
            </thead>
            <tbody>
              {errors.map((e) => (
                <tr key={e.id} className="border-b border-black/5 align-top dark:border-white/10">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{formatDateTime(e.createdAt)}</td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
                        e.level === "error" ? "bg-red-700 text-white" : "bg-amber-500/25"
                      }`}
                    >
                      {e.level === "error" ? "⛔ Error" : "⚠ Warning"}
                    </span>
                  </td>
                  <th scope="row" className="py-1.5 pr-3 font-normal">
                    {sourceLabel(e.source)}
                    {e.studentId && names.get(e.studentId) ? <span className="opacity-70"> · {names.get(e.studentId)}</span> : null}
                  </th>
                  <td className="py-1.5 pr-3">
                    <span className="font-medium">{e.name}</span>
                    {e.status ? <span className="opacity-70"> (HTTP {e.status})</span> : null}: {e.message}
                  </td>
                  <td className="py-1.5 font-mono text-xs opacity-70">{e.requestId ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
