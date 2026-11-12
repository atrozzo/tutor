import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { startTopicAction } from "@/app/actions/progress";
import { StatusBadge } from "@/components/progress";
import { buttonClass, Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { requireUser } from "@/lib/auth/dal";
import { startFreshSessionAction } from "@/app/actions/chat";
import { Markdown } from "@/components/Markdown";
import { sessionsWithMessages } from "@/lib/chatSessions";
import { formatDate } from "@/lib/format";
import { stripMarkers } from "@/lib/lessonMarkers";
import { getStudentTopic, type PathStatus } from "@/lib/progress";
import { listAttempts, quizInProgress, reviewableQuiz, scoreSummary } from "@/lib/quiz/service";
import { VoiceSettingsProvider } from "@/components/voiceSettings";
import { getVoiceSettings } from "@/lib/voiceSettings";
import { Chat } from "./Chat";

/** A topic's overview. The tutor conversation (S09) and the quiz (S15) plug in here. */
export default function TopicPage(props: PageProps<"/learn/topics/[id]">) {
  return (
    <PageFrame title="Topic">
      <Suspense fallback={<Loading />}>
        <TopicOverview params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </PageFrame>
  );
}

async function TopicOverview({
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
  const { best, latest } = scoreSummary(listAttempts(db(), user.id, topic.id));
  // ?review=<quizId> from "Review my mistakes" (S18).
  const review = Number((await searchParams).review);
  const reviewQuizId = Number.isInteger(review) && reviewableQuiz(db(), user.id, topic.id, review) ? review : undefined;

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
          {best !== null && (
            <span className="text-sm opacity-80">
              Best quiz score {best}%{latest !== null && latest !== best ? ` · latest ${latest}%` : ""}
            </span>
          )}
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
      ) : quizInProgress(db(), user.id, topic.id) ? (
        // The tutor is closed while the quiz is being written or answered (S16).
        <div role="region" aria-label="Quiz" className="space-y-2 rounded-xl border-2 border-blue-600 bg-blue-500/10 px-4 py-4">
          <p className="text-lg font-semibold">Your quiz is open</p>
          <p className="text-sm opacity-80">The tutor chat is back once you&apos;ve submitted it.</p>
          <Link href={`/learn/topics/${topic.id}/quiz`} className={`${buttonClass} inline-block`}>
            Continue the quiz
          </Link>
        </div>
      ) : (
        <VoiceSettingsProvider initial={getVoiceSettings(db(), user.id)}>
          <TopicChat studentId={user.id} topicId={topic.id} status={topic.status} reviewQuizId={reviewQuizId} />
        </VoiceSettingsProvider>
      )}
    </div>
  );
}

/**
 * The tutor chat for the open session, with earlier sessions (and their
 * summaries) shown above it. The hidden lesson kick-off is never displayed.
 */
function TopicChat({
  studentId,
  topicId,
  status,
  reviewQuizId,
}: {
  studentId: number;
  topicId: number;
  status: PathStatus;
  reviewQuizId?: number;
}) {
  const all = sessionsWithMessages(db(), studentId, topicId);
  const current = all.find((s) => s.session.endedAt === null);
  const earlier = all.filter((s) => s.session.endedAt !== null && s.messages.some((m) => !m.hidden));
  const messages = current?.messages ?? [];
  const last = messages[messages.length - 1];
  const visible = (list: typeof messages) =>
    list.filter((m) => !m.hidden).map((m) => ({ id: m.id, role: m.role, content: m.content }));

  return (
    <div className="space-y-4">
      {earlier.length > 0 && (
        <details className="rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
          <summary className="cursor-pointer font-medium">
            Earlier sessions ({earlier.length})
          </summary>
          <ol className="mt-3 space-y-4" aria-label="Earlier sessions">
            {earlier.map(({ session, messages: msgs }) => (
              <li key={session.id} className="space-y-2">
                <p className="text-sm font-medium opacity-80">
                  {formatDate(session.startedAt)} · {msgs.filter((m) => !m.hidden).length} messages
                </p>
                {session.summary && (
                  <div className="rounded-lg bg-black/5 dark:bg-white/10 px-3 py-2 text-sm">
                    <p className="font-medium">What you covered</p>
                    <Markdown text={session.summary} />
                  </div>
                )}
                <details className="text-sm">
                  <summary className="cursor-pointer opacity-80">Show the conversation</summary>
                  <div className="mt-2 space-y-2">
                    {visible(msgs).map((m) => (
                      <div key={m.id} className={m.role === "user" ? "text-right" : ""}>
                        <span className="text-xs opacity-60">{m.role === "user" ? "You" : "Tutor"}</span>
                        {m.role === "user" ? <p className="whitespace-pre-wrap">{m.content}</p> : <Markdown text={stripMarkers(m.content)} />}
                      </div>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ol>
        </details>
      )}

      <Chat
        // A new session gets a fresh chat (and with it the tutor's welcome back).
        key={current?.session.id ?? "new"}
        topicId={topicId}
        initialMessages={visible(messages)}
        conversationStarted={messages.length > 0}
        initiallyUnanswered={last?.role === "user"}
        initiallyQuizReady={status === "quiz_pending" || status === "passed"}
        // Only an empty session can start as a review.
        reviewQuizId={messages.length === 0 ? reviewQuizId : undefined}
      />

      {messages.some((m) => !m.hidden) && (
        <form action={startFreshSessionAction} className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 dark:border-white/15 pt-3 text-sm">
          <span className="opacity-70">Coming back another day? The tutor keeps notes of this session.</span>
          <input type="hidden" name="topicId" value={topicId} />
          <button type="submit" className="rounded-md border px-3 py-1.5 hover:bg-black/5 dark:hover:bg-white/10">
            Start a fresh session
          </button>
        </form>
      )}
    </div>
  );
}
