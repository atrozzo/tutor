import { retryGradingAction } from "@/app/actions/quiz";
import { Markdown } from "@/components/Markdown";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import { buttonClass } from "@/components/ui";
import type { QuestionKind } from "@/db/enums";
import { formatDate } from "@/lib/format";
import type { QuizResults } from "@/lib/quiz/service";

const KIND_LABEL: Record<QuestionKind, string> = {
  multiple_choice: "Multiple choice",
  short_answer: "Short answer",
  worked_problem: "Worked problem",
};
const letter = (i: number) => String.fromCharCode(65 + i);
/** Keep each line of working on its own line. */
const lines = (text: string) => text.replace(/\n/g, "  \n");

/**
 * Score and feedback (S17). Multiple choice is marked as soon as the quiz is
 * submitted; open answers show "Marking…" until the AI has marked them.
 */
export function Results({ results, passMark }: { results: QuizResults; passMark: number }) {
  const graded = results.status === "graded";
  const marking = !graded && !results.gradeError;

  return (
    <div className="space-y-5">
      <RefreshWhilePending active={marking} />
      {graded ? (
        <section
          aria-label="Score"
          className={`space-y-1 rounded-xl border-2 px-4 py-4 ${
            results.passed ? "border-green-600 bg-green-500/10" : "border-amber-600 bg-amber-500/10"
          }`}
        >
          <p className="text-3xl font-semibold">{results.percent}%</p>
          <p>
            {results.score} out of {results.maxScore} marks
          </p>
          <p className="text-lg font-semibold">{results.passed ? "Passed" : "Not yet"}</p>
          <p className="text-sm opacity-80">
            {results.passed
              ? "Well done: you've passed this topic!"
              : `You need ${passMark}% to pass. Have a look at the feedback below, then go over it with the tutor.`}
          </p>
        </section>
      ) : results.gradeError ? (
        <div className="space-y-3">
          <p role="alert">Your written answers couldn&apos;t be marked: {results.gradeError}</p>
          <form action={retryGradingAction}>
            <input type="hidden" name="quizId" value={results.id} />
            <button type="submit" className={buttonClass}>
              Try again
            </button>
          </form>
        </div>
      ) : (
        <p role="status" className="rounded-lg border-2 border-blue-600 bg-blue-500/10 px-4 py-3">
          Quiz submitted{results.submittedAt ? ` on ${formatDate(results.submittedAt)}` : ""}. Marking your written answers… The page
          updates by itself.
        </p>
      )}

      <section aria-label="Your answers" className="space-y-3">
        <h3 className="text-lg font-semibold">Your answers</h3>
        <ol className="space-y-3">
          {results.questions.map((q) => {
            const right = q.score !== null && q.score === q.maxMarks;
            return (
              <li key={q.id} aria-label={`Question ${q.position}`} className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
                <p className="flex justify-between gap-3 text-sm">
                  <span className="opacity-70">
                    Question {q.position} · {KIND_LABEL[q.kind]}
                  </span>
                  <span className={`font-medium ${q.score === null ? "opacity-70" : right ? "text-green-700 dark:text-green-400" : ""}`}>
                    {q.score === null ? "Marking…" : `${q.score} / ${q.maxMarks}`}
                  </span>
                </p>
                <Markdown text={q.prompt} />

                {q.options ? (
                  <ul className="space-y-1" aria-label="Options">
                    {q.options.map((o, i) => {
                      const chosen = q.answer?.selectedOption === i;
                      const correct = q.correctOption === i;
                      return (
                        <li
                          key={i}
                          className={`flex gap-2 rounded-lg px-3 py-1.5 ${
                            correct ? "bg-green-500/15" : chosen ? "bg-red-500/10" : ""
                          }`}
                        >
                          <span className="font-medium">{letter(i)}.</span>
                          <span className="flex-1">
                            <Markdown text={o} />
                          </span>
                          <span className="text-sm">
                            {chosen && "Your answer"}
                            {chosen && correct && " · "}
                            {correct && "Correct answer"}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2 text-sm">
                    <p className="text-xs font-medium opacity-70">Your answer</p>
                    {q.answer?.text ? <Markdown text={lines(q.answer.text)} /> : <p className="italic opacity-70">Not answered</p>}
                  </div>
                )}
                {!q.answer && q.options && <p className="text-sm italic opacity-70">Not answered</p>}

                {q.feedback && q.score !== null && (
                  <div role="note" aria-label="Feedback" className="text-sm">
                    <Markdown text={q.feedback} />
                  </div>
                )}
                {graded && (
                  <details className="text-sm">
                    <summary className="cursor-pointer opacity-80">{q.options ? "Why" : "A good answer"}</summary>
                    <div className="mt-1">
                      <Markdown text={lines(q.modelAnswer)} />
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
