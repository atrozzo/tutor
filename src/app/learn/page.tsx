import { Suspense } from "react";
import Link from "next/link";
import { LogoutButton } from "@/components/LogoutButton";
import { ProgressBar } from "@/components/progress";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { continueTarget, subjectSummaries } from "@/lib/progress";
import { listActiveSubjectsForStudent } from "@/lib/subjects";

/** Student home: Continue, then their own subjects with progress. */
export default function LearnPage() {
  return (
    <PageFrame title="My study">
      <Suspense fallback={<Loading />}>
        <StudentHome />
      </Suspense>
    </PageFrame>
  );
}

async function StudentHome() {
  const user = await requireUser("student");
  // Always scoped to the signed-in student: never take a student id from the request.
  const subjects = listActiveSubjectsForStudent(db(), user.id);
  const summaries = subjectSummaries(db(), user.id);
  const next = continueTarget(db(), user.id);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-xl">
          Hi <strong>{user.displayName}</strong>
          {user.schoolYear && <span className="opacity-60"> · {user.schoolYear}</span>}
        </p>
        <LogoutButton />
      </div>

      {next && (
        <Link
          href={`/learn/topics/${next.topicId}`}
          aria-label={`Continue ${next.title}`}
          className="block rounded-xl bg-blue-600 px-5 py-4 text-white shadow-sm hover:bg-blue-700"
        >
          <span className="block text-sm opacity-90">Continue where you left off</span>
          <span className="block text-lg font-semibold">
            {next.title} <span className="font-normal opacity-90">· {next.subjectName}</span>
          </span>
          {next.status === "quiz_pending" && <span className="block text-sm opacity-90">Your quiz is ready</span>}
        </Link>
      )}

      <section className="space-y-3" aria-labelledby="my-subjects">
        <h2 id="my-subjects" className="text-lg font-semibold">
          My subjects
        </h2>
        {subjects.length === 0 ? (
          <p className="opacity-75">Your subjects will appear here once your parent adds them.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="My subjects">
            {subjects.map((s) => {
              const summary = summaries.get(s.id);
              return (
                <li key={s.id}>
                  <Link
                    href={`/learn/subjects/${s.id}`}
                    className="block h-full space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-4 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <span className="block text-lg font-medium">{s.name}</span>
                    <span className="block text-sm opacity-70">
                      {s.cycle} · {s.level}
                    </span>
                    {summary ? (
                      <ProgressBar passed={summary.passed} total={summary.total} label={`${s.name} progress`} />
                    ) : (
                      <span className="block text-sm">Topics coming soon</span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
