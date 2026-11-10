import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startTopicAction } from "@/app/actions/progress";
import { StatusBadge } from "@/components/progress";
import { buttonClass, Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { getStudentTopic } from "@/lib/progress";

/** A topic's overview. The tutor conversation (S09) and the quiz (S15) plug in here. */
export default function TopicPage(props: PageProps<"/learn/topics/[id]">) {
  return (
    <PageFrame title="Topic">
      <Suspense fallback={<Loading />}>
        <TopicOverview params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function TopicOverview({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("student");
  const id = Number((await params).id);
  const topic = Number.isInteger(id) ? getStudentTopic(db(), user.id, id) : undefined;
  if (!topic) notFound();

  return (
    <div className="space-y-5">
      <Link href={`/learn/subjects/${topic.subjectId}`} className="inline-block underline">
        ← {topic.subjectName}
      </Link>
      <header className="space-y-2">
        <h2 className="text-2xl font-semibold">
          {topic.position}. {topic.title}
        </h2>
        <p className="flex flex-wrap items-center gap-2">
          <StatusBadge status={topic.status} />
          {topic.bestScore !== null && <span className="text-sm opacity-80">Best quiz score {topic.bestScore}%</span>}
        </p>
      </header>

      <section aria-labelledby="objectives" className="space-y-2">
        <h3 id="objectives" className="font-semibold">
          By the end you will be able to:
        </h3>
        <ul className="list-disc space-y-1 pl-5">
          {topic.objectives.map((o, i) => (
            <li key={i}>{o}</li>
          ))}
        </ul>
      </section>

      {topic.status === "not_started" ? (
        <form action={startTopicAction}>
          <input type="hidden" name="topicId" value={topic.id} />
          <button type="submit" className={buttonClass}>
            Start this topic
          </button>
        </form>
      ) : (
        <div className="space-y-3 rounded-xl bg-black/5 dark:bg-white/10 px-4 py-4">
          <p>Your tutor for this topic is being prepared. Lessons and quizzes arrive in the next updates.</p>
          <form action={startTopicAction}>
            <input type="hidden" name="topicId" value={topic.id} />
            <button type="submit" className={buttonClass}>
              Continue this topic
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
