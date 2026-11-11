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
import { formatDate } from "@/lib/format";
import { getStudentTopic } from "@/lib/progress";
import { studentQuiz } from "@/lib/quiz/service";
import { QuizRunner } from "./QuizRunner";

const KIND_LABEL: Record<QuestionKind, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  worked_problem: "Worked problem",
};

/** The end-of-topic quiz: written (S15), answered one question at a time (S16), scored in S17. */
export default function QuizPage(props: PageProps<"/learn/topics/[id]/quiz">) {
  return (
    <PageFrame title="Quiz">
      <Suspense fallback={<Loading />}>
        <QuizView params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </PageFrame>
  );
}

/** The question to open, from ?q=N (1-based); past the last question is the review screen. */
function initialIndex(search: Record<string, string | string[] | undefined>, total: number): number {
  const q = Number(Array.isArray(search.q) ? search.q[0] : search.q);
  return Number.isInteger(q) && q >= 1 ? Math.min(q - 1, total) : 0;
}

async function QuizView({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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
      ) : quiz.status === "submitted" ? (
        <section aria-label="Your answers" className="space-y-4">
          <p role="status" className="rounded-lg border-2 border-green-600 bg-green-500/10 px-4 py-3">
            Quiz submitted{quiz.submittedAt ? ` on ${formatDate(quiz.submittedAt)}` : ""}. Well done! Your score and feedback will
            appear here in the next update. The tutor chat is open again.
          </p>
          <ol className="space-y-3">
            {quiz.questions.map((q) => {
              const a = quiz.answers[q.id];
              const given = q.options ? (a?.selectedOption != null ? q.options[a.selectedOption] : null) : a?.text;
              return (
                <li key={q.id} aria-label={`Question ${q.position}`} className="space-y-1 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
                  <p className="text-sm opacity-70">
                    Question {q.position} · {KIND_LABEL[q.kind]}
                  </p>
                  <Markdown text={q.prompt} />
                  <div className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2 text-sm">
                    <p className="text-xs font-medium opacity-70">Your answer</p>
                    {given ? <Markdown text={q.options ? given : given.replace(/\n/g, "  \n")} /> : <p className="italic opacity-70">Not answered</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ) : (
        <QuizRunner
          key={quiz.id}
          quizId={quiz.id}
          questions={quiz.questions}
          initialAnswers={quiz.answers}
          initialIndex={initialIndex(await searchParams, quiz.questions.length)}
        />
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
