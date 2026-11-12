import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AnswerPhoto } from "@/components/AnswerPhoto";
import { Markdown } from "@/components/Markdown";
import { Loading, PageFrame } from "@/components/ui";
import type { QuestionKind } from "@/db/enums";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { loadEnv } from "@/lib/env";
import { formatDate } from "@/lib/format";
import { parentAttempt } from "@/lib/quiz/override";
import { OverrideForm } from "./OverrideForm";

const KIND_LABEL: Record<QuestionKind, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  worked_problem: "Worked problem",
};
const letter = (i: number) => String.fromCharCode(65 + i);
const lines = (text: string) => text.replace(/\n/g, "  \n");

/** A quiz attempt for the parent (S24): questions, the child's answers, the AI's marks and feedback, and mark changes. */
export default function QuizAttemptPage(props: PageProps<"/admin/quizzes/[id]">) {
  return (
    <PageFrame title="Quiz attempt" wide>
      <Suspense fallback={<Loading />}>
        <Attempt params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function Attempt({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("parent");
  const id = Number((await params).id);
  const data = Number.isInteger(id) ? parentAttempt(db(), id) : undefined;
  if (!data) notFound();
  const { results: r } = data;
  const graded = r.status === "graded";
  const passMark = loadEnv().PASS_MARK;

  return (
    <div className="space-y-5">
      <Link href={`/admin/progress/${data.studentId}`} className="inline-block underline">
        ← {data.studentName}&apos;s progress
      </Link>
      <header className="space-y-1">
        <h2 className="text-2xl font-semibold">
          {data.subjectName}: {data.topicTitle}
        </h2>
        <p className="opacity-80">
          {data.studentName} · attempt {r.attempt}
          {r.submittedAt ? ` · ${formatDate(r.submittedAt)}` : ""}
        </p>
      </header>

      {data.attempts.length > 1 && (
        <nav aria-label="Attempts" className="flex flex-wrap gap-2 text-sm">
          {data.attempts
            .filter((a) => a.status === "graded" || a.status === "submitted")
            .map((a) => (
              <Link
                key={a.id}
                href={`/admin/quizzes/${a.id}`}
                aria-current={a.id === r.id ? "page" : undefined}
                className={`rounded-full border px-3 py-1 ${a.id === r.id ? "border-blue-600 bg-blue-600 text-white" : "border-black/20 dark:border-white/25"}`}
              >
                Attempt {a.attempt}
                {a.percent !== null ? ` · ${a.percent}%` : ""}
              </Link>
            ))}
        </nav>
      )}

      <section aria-label="Total" className={`rounded-xl border-2 px-4 py-3 ${!graded ? "" : r.passed ? "border-green-600 bg-green-500/10" : "border-amber-600 bg-amber-500/10"}`}>
        {graded ? (
          <p>
            <span className="text-2xl font-semibold">{r.percent}%</span> · {r.score} out of {r.maxScore} marks ·{" "}
            <strong>{r.passed ? "Passed" : "Not yet"}</strong> <span className="text-sm opacity-70">(pass mark {passMark}%)</span>
          </p>
        ) : (
          <p>Still being marked{r.gradeError ? `: ${r.gradeError}` : "…"}</p>
        )}
      </section>

      <ol className="space-y-4" aria-label="Questions">
        {r.questions.map((q) => {
          const changes = data.history.get(q.id) ?? [];
          return (
            <li key={q.id} aria-label={`Question ${q.position}`} className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
              <p className="flex flex-wrap justify-between gap-2 text-sm">
                <span className="opacity-70">
                  Question {q.position} · {KIND_LABEL[q.kind]}
                </span>
                <span className="font-medium" data-testid="mark">
                  {q.score === null ? "Marking…" : `${q.score} / ${q.maxMarks}`}
                  {q.aiScore !== null && q.aiScore !== q.score && <span className="ml-2 font-normal opacity-70">(AI gave {q.aiScore})</span>}
                </span>
              </p>
              <Markdown text={q.prompt} />
              {q.options ? (
                <ul className="space-y-1 text-sm" aria-label="Options">
                  {q.options.map((o, i) => (
                    <li key={i} className={`flex gap-2 rounded-lg px-3 py-1 ${q.correctOption === i ? "bg-green-500/15" : q.answer?.selectedOption === i ? "bg-red-500/10" : ""}`}>
                      <span className="font-medium">{letter(i)}.</span>
                      <span className="flex-1">
                        <Markdown text={o} />
                      </span>
                      <span>
                        {q.answer?.selectedOption === i && "Their answer"}
                        {q.answer?.selectedOption === i && q.correctOption === i && " · "}
                        {q.correctOption === i && "Correct"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2 text-sm">
                  <p className="text-xs font-medium opacity-70">Their answer</p>
                  {q.answer?.text ? <Markdown text={lines(q.answer.text)} /> : <p className="italic opacity-70">Not answered</p>}
                  {q.answer?.photo && <AnswerPhoto quizId={r.id} questionId={q.id} label="Photo of their working" />}
                </div>
              )}
              {q.options && !q.answer && <p className="text-sm italic opacity-70">Not answered</p>}
              {q.feedback && (
                <div className="text-sm">
                  <span className="text-xs font-medium opacity-70">AI feedback</span>
                  <Markdown text={q.feedback} />
                </div>
              )}
              <details className="text-sm">
                <summary className="cursor-pointer opacity-80">Model answer{q.rubric.length > 0 ? " and marking guide" : ""}</summary>
                <div className="mt-1 space-y-2">
                  <Markdown text={lines(q.modelAnswer)} />
                  {q.rubric.length > 0 && (
                    <ul className="list-disc pl-5">
                      {q.rubric.map((c, i) => (
                        <li key={i}>
                          {c.criterion} ({c.marks} {c.marks === 1 ? "mark" : "marks"})
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </details>
              {changes.length > 0 && (
                <ul className="space-y-1 text-sm" aria-label="Mark changes">
                  {changes.map((c, i) => (
                    <li key={i} className="rounded-lg bg-blue-500/10 px-3 py-1.5">
                      Changed from {c.previousScore} to {c.newScore} on {formatDate(c.createdAt)}: “{c.note}”
                    </li>
                  ))}
                </ul>
              )}
              {graded && q.score !== null && <OverrideForm quizId={r.id} questionId={q.id} score={q.score} maxMarks={q.maxMarks} />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
