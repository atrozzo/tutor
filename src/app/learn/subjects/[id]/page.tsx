import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProgressBar, StatusBadge } from "@/components/progress";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { getStudentSubject, learningPath } from "@/lib/progress";

/** A subject's learning path: topics in order with the student's status and best score. */
export default function SubjectPathPage(props: PageProps<"/learn/subjects/[id]">) {
  return (
    <PageFrame title="My topics">
      <Suspense fallback={<Loading />}>
        <SubjectPath params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function SubjectPath({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("student");
  const id = Number((await params).id);
  const subject = Number.isInteger(id) ? getStudentSubject(db(), user.id, id) : undefined;
  if (!subject) notFound();
  const path = learningPath(db(), user.id, subject.id);
  const passed = path.filter((p) => p.status === "passed").length;
  const nextUp = path.find((p) => p.status !== "passed");

  return (
    <div className="space-y-5">
      <Link href="/learn" className="inline-block underline">
        ← My subjects
      </Link>
      <header className="space-y-2">
        <h2 className="text-2xl font-semibold">{subject.name}</h2>
        <p className="text-sm opacity-70">
          {subject.cycle} · {subject.level}
        </p>
        {path.length > 0 && <ProgressBar passed={passed} total={path.length} label={`${subject.name} progress`} />}
      </header>

      {path.length === 0 ? (
        <p className="opacity-75">Topics for {subject.name} are coming soon.</p>
      ) : (
        <ol className="space-y-2" aria-label="Topics">
          {path.map((t) => (
            <li key={t.id}>
              <Link
                href={`/learn/topics/${t.id}`}
                aria-label={`${t.position}. ${t.title}`}
                className={
                  "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 hover:bg-black/5 dark:hover:bg-white/10 " +
                  (t.id === nextUp?.id ? "border-blue-600 ring-1 ring-blue-600" : "border-black/15 dark:border-white/20")
                }
              >
                <span className="min-w-0 font-medium">
                  <span className="opacity-60">{t.position}.</span> {t.title}
                  {t.id === nextUp?.id && <span className="ml-2 text-xs text-blue-700 dark:text-blue-300">Next up</span>}
                </span>
                <span className="flex items-center gap-2">
                  {t.bestScore !== null && <span className="text-sm opacity-80">Best {t.bestScore}%</span>}
                  <StatusBadge status={t.status} />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
