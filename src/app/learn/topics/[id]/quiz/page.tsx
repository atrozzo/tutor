import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startQuizAction } from "@/app/actions/quiz";
import { Markdown } from "@/components/Markdown";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import { buttonClass, Loading, PageFrame } from "@/components/ui";
import type { QuestionKind } from "@/db/schema";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { getStudentTopic } from "@/lib/progress";
import { studentQuiz } from "@/lib/quiz/service";

const KIND_LABEL: Record<QuestionKind, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  worked_problem: "Worked problem",
};

/** The end-of-topic quiz (S15). Answering one question at a time comes in S16. */
export default function QuizPage(props: PageProps<"/learn/topics/[id]/quiz">) {
  return (
    <PageFrame title="Quiz">
      <Suspense fallback={<Loading />}>
        <QuizView params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function QuizView({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser("student");
  const id = Number((await params).id);
  const topic = Number.isInteger(id) ? getStudentTopic(db(), user.id, id) : undefined;
  if (!topic) notFound();
  const quiz = studentQuiz(db(), user.id, topic.id);
  const locked = topic.status !== "quiz_pending" && topic.status !== "passed";

  return (
    <div className="space-y-5">
      <Link href={`/learn/topics/${topic.id}`} className="inline-block underline">
        ← {topic.title}
      </Link>
      <h2 className="text-2xl font-semibold">Quiz: {topic.title}</h2>

      {locked ? (
        <p role="status">Finish the lesson with the tutor first: the quiz opens when every objective is covered.</p>
      ) : !quiz ? (
        <TryForm topicId={topic.id} label="Take the quiz" />
      ) : quiz.status === "generating" ? (
        <div role="status" className="space-y-1">
          <RefreshWhilePending active />
          <p className="font-medium">Writing your quiz…</p>
          <p className="text-sm opacity-80">This takes up to a minute. The page updates by itself.</p>
        </div>
      ) : quiz.status === "failed" ? (
        <div className="space-y-3">
          <p role="alert">The quiz couldn&apos;t be written: {quiz.error}</p>
          <TryForm topicId={topic.id} label="Try again" />
        </div>
      ) : (
        <section aria-label="Questions" className="space-y-4">
          <p className="opacity-80">
            {quiz.questions.length} questions · {quiz.questions.reduce((sum, q) => sum + q.maxMarks, 0)} marks
            {quiz.attempt > 1 ? ` · attempt ${quiz.attempt}` : ""}
          </p>
          <ol className="space-y-4">
            {quiz.questions.map((q) => (
              <li key={q.id} aria-label={`Question ${q.position}`} className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
                <p className="text-sm opacity-70">
                  Question {q.position} · {KIND_LABEL[q.kind]} · {q.maxMarks} {q.maxMarks === 1 ? "mark" : "marks"}
                </p>
                <Markdown text={q.prompt} />
                {q.options && (
                  <ol className="list-[upper-alpha] space-y-1 pl-6" aria-label="Options">
                    {q.options.map((o, i) => (
                      <li key={i}>
                        <Markdown text={o} />
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ol>
          <p role="note" className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2 text-sm">
            Have a look through the questions. Answering them here opens in the next update.
          </p>
        </section>
      )}
    </div>
  );
}

function TryForm({ topicId, label }: { topicId: number; label: string }) {
  return (
    <form action={startQuizAction}>
      <input type="hidden" name="topicId" value={topicId} />
      <button type="submit" className={buttonClass}>
        {label}
      </button>
    </form>
  );
}
