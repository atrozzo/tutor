import { Suspense } from "react";
import { LogoutButton } from "@/components/LogoutButton";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { listActiveSubjectsForStudent } from "@/lib/subjects";
import { publishedTopicCounts } from "@/lib/topics/service";

/** Student home: their own active subjects. Topics and the learning path arrive in S07. */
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
  const topicCounts = publishedTopicCounts(db(), user.id);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-xl">
          Hi <strong>{user.displayName}</strong>
          {user.schoolYear && <span className="opacity-60"> · {user.schoolYear}</span>}
        </p>
        <LogoutButton />
      </div>

      <section className="space-y-3" aria-labelledby="my-subjects">
        <h2 id="my-subjects" className="text-lg font-semibold">
          My subjects
        </h2>
        {subjects.length === 0 ? (
          <p className="opacity-75">Your subjects will appear here once your parent adds them.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label="My subjects">
            {subjects.map((s) => (
              <li key={s.id} className="rounded-xl border border-black/15 dark:border-white/20 px-4 py-4">
                <p className="text-lg font-medium">{s.name}</p>
                <p className="text-sm opacity-70">
                  {s.cycle} · {s.level}
                </p>
                <p className="mt-1 text-sm">
                  {(topicCounts.get(s.id) ?? 0) === 0
                    ? "Topics coming soon"
                    : `${topicCounts.get(s.id)} topic${topicCounts.get(s.id) === 1 ? "" : "s"}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
