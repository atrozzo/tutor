import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startQuizAction } from "@/app/actions/quiz";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import { buttonClass, Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { getStudentTopic } from "@/lib/progress";
import { loadEnv } from "@/lib/env";
import { listAttempts, quizResults, studentQuiz } from "@/lib/quiz/service";
import { VoiceSettingsProvider } from "@/components/voiceSettings";
import { getVoiceSettings } from "@/lib/voiceSettings";
import { QuizRunner } from "./QuizRunner";
import { Results } from "./Results";

/** The end-of-topic quiz: written (S15), answered one question at a time (S16), then scored with feedback (S17). */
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
  const results = quizResults(db(), user.id, topic.id);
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
      ) : results ? (
        <Results results={results} passMark={loadEnv().PASS_MARK} topicId={topic.id} attempts={listAttempts(db(), user.id, topic.id)} />
      ) : (
        <VoiceSettingsProvider initial={getVoiceSettings(db(), user.id)}>
          <QuizRunner
            key={quiz.id}
            quizId={quiz.id}
            questions={quiz.questions}
            initialAnswers={quiz.answers}
            initialIndex={initialIndex(await searchParams, quiz.questions.length)}
          />
        </VoiceSettingsProvider>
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
