import { z } from "zod";
import { reportError, requestIdFrom } from "@/lib/log";
import { BudgetExceededError } from "@/lib/ai/budget";
import { db } from "@/db";
import { chatAi } from "@/lib/ai/chatAi";
import { AiNotConfiguredError, describeAiError } from "@/lib/ai/client";
import { logUsage } from "@/lib/ai/usage";
import { readSessionUser } from "@/lib/auth/dal";
import {
  appendMessage,
  ChatError,
  getTutorContext,
  LESSON_KICKOFF,
  listChat,
  MAX_MESSAGE_CHARS,
  TUTOR_RULES,
} from "@/lib/chat";
import { earlierSummaries, needsRollover, openSession, rollOver, sessionMessages } from "@/lib/chatSessions";
import { loadEnv } from "@/lib/env";
import { GuardUnavailableError, recentForGuard, recordVerdict, SERVER_WRITTEN } from "@/lib/guard";
import { offTopicStreak, redirectText } from "@/lib/offTopic";
import { HELP_KINDS, HELP_REQUESTS, type HelpKind } from "@/lib/helpRequests";
import { hasQuizReady } from "@/lib/lessonMarkers";
import { markQuizPending, startTopic } from "@/lib/progress";
import { markReviewed, quizInProgress, reviewableQuiz, reviewKickoff } from "@/lib/quiz/service";
import { LEAK_REPLY, leaksRules, unsafeReply, wellbeingReply } from "@/lib/safety";

const Body = z.union([
  z.object({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }),
  z.object({ retry: z.literal(true) }),
  z.object({ start: z.literal(true) }),
  z.object({ help: z.enum(HELP_KINDS as [HelpKind, ...HelpKind[]]) }),
  z.object({ review: z.number().int().positive() }),
]);

/** One line of the response stream (newline-delimited JSON). */
export type ChatEvent =
  | { type: "user"; message: { id: number; role: "user"; content: string } }
  | { type: "delta"; text: string }
  | { type: "done"; message: { id: number; role: "assistant"; content: string } }
  | { type: "quiz_ready" }
  | { type: "error"; message: string };

/**
 * POST /api/topics/:id/chat — send a message, press a help button, retry the
 * last unanswered one, or start the lesson (empty conversation only), and stream
 * the tutor's reply as newline-delimited JSON events.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/topics/[id]/chat">) {
  const requestId = requestIdFrom(request.headers.get("x-request-id"));
  const user = await readSessionUser();
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (user.role !== "student") return Response.json({ error: "Only students chat with the tutor." }, { status: 403 });

  const topicId = Number((await ctx.params).id);
  const context = Number.isInteger(topicId) ? getTutorContext(db(), user.id, topicId) : undefined;
  if (!context) return Response.json({ error: "Topic not found." }, { status: 404 });

  // The tutor is closed while the quiz is being written or answered (S16).
  if (quizInProgress(db(), user.id, topicId)) {
    return Response.json({ error: "Finish your quiz first: the tutor is back once you've submitted it." }, { status: 409 });
  }

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: `Write a message of up to ${MAX_MESSAGE_CHARS} characters.` }, { status: 400 });
  }

  // Work in the open session (S11). A new message after a break, or in a long
  // session, first closes the session with a summary and opens a new one.
  const env = loadEnv();
  // Claude or OpenAI, as the parent chose (ADR-10).
  const ai = chatAi(db(), env);
  const summaryDeps = { complete: ai.complete };
  const sessionInput = { studentId: user.id, topicId, topicTitle: context.topicTitle, objectives: context.objectives };
  let session = openSession(db(), user.id, topicId);
  const inSession = sessionMessages(db(), session.id);
  const lastInSession = inSession[inSession.length - 1];

  let userMessage: ReturnType<typeof appendMessage> | undefined;
  if ("message" in body.data || "help" in body.data) {
    if ("help" in body.data && listChat(db(), user.id, topicId).length === 0) {
      return Response.json({ error: "Start the lesson first." }, { status: 409 });
    }
    if (needsRollover(inSession)) session = await rollOver(db(), summaryDeps, sessionInput);
    // A help button: the server chooses the wording the tutor rules expect.
    const text = "message" in body.data ? body.data.message : HELP_REQUESTS[body.data.help].message;
    userMessage = appendMessage(db(), user.id, topicId, "user", text, { sessionId: session.id });
    if ("help" in body.data) recordVerdict(db(), userMessage.id, SERVER_WRITTEN);
  } else if ("start" in body.data) {
    // The lesson intro, once per session. The kick-off turn is hidden.
    if (lastInSession) return Response.json({ error: "The lesson has already started." }, { status: 409 });
    const kickoff = appendMessage(db(), user.id, topicId, "user", LESSON_KICKOFF, { hidden: true, sessionId: session.id });
    recordVerdict(db(), kickoff.id, SERVER_WRITTEN);
  } else if ("review" in body.data) {
    // "Review my mistakes" (S18): a fresh session that starts from the quiz's missed questions.
    if (lastInSession) return Response.json({ error: "The review has already started." }, { status: 409 });
    const results = reviewableQuiz(db(), user.id, topicId, body.data.review);
    if (!results) return Response.json({ error: "There's nothing to review." }, { status: 409 });
    const kickoff = appendMessage(db(), user.id, topicId, "user", reviewKickoff(results), { hidden: true, sessionId: session.id });
    recordVerdict(db(), kickoff.id, SERVER_WRITTEN);
    markReviewed(db(), user.id, results.id);
  } else if (lastInSession?.role !== "user") {
    return Response.json({ error: "There's nothing to retry." }, { status: 409 });
  }

  // Every student-typed message is checked before it can reach the tutor (S12):
  // a new one, or a retried one that couldn't be checked last time.
  const toCheck = userMessage && !("help" in body.data) ? userMessage : "retry" in body.data && !lastInSession?.guardVerdict ? lastInSession : undefined;
  startTopic(db(), user.id, topicId); // records activity for Continue

  const encoder = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController, event: ChatEvent) =>
    controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

  const stream = new ReadableStream({
    async start(controller) {
      if (userMessage) send(controller, { type: "user", message: { id: userMessage.id, role: "user", content: userMessage.content } });

      if (toCheck) {
        try {
          const result = await ai.classify({
            context,
            recent: recentForGuard(sessionMessages(db(), session.id), toCheck),
            message: toCheck.content,
          });
          recordVerdict(db(), toCheck.id, result);
          if (result.usage && result.model) logUsage(db(), { feature: "guard", model: result.model, usage: result.usage, studentId: user.id });

          if (result.verdict !== "on_topic") {
            // Off-topic (S13), unsafe or well-being (S14): a fixed reply from the app;
            // the tutor model is not called. The verdict is the parent's flag (S25).
            const content =
              result.verdict === "off_topic"
                ? redirectText(context.subjectName, context.topicTitle, offTopicStreak(sessionMessages(db(), session.id)))
                : result.verdict === "unsafe"
                  ? unsafeReply(context.topicTitle)
                  : wellbeingReply(context.studentName, context.topicTitle);
            const saved = appendMessage(db(), user.id, topicId, "assistant", content, { sessionId: session.id, fromApp: true });
            send(controller, { type: "done", message: { id: saved.id, role: "assistant", content } });
            controller.close();
            return;
          }
        } catch (err) {
          // Not configured or over the cap: say so (the check never ran); otherwise "couldn't check".
          const cause = err instanceof GuardUnavailableError ? (err.cause ?? err) : err;
          reportError(db(), "chat.guard", cause, {
            requestId,
            studentId: user.id,
            level: cause instanceof BudgetExceededError ? "warn" : "error",
          });
          // Fail closed: an unchecked message never reaches the tutor. Retry checks it again.
          const message =
            cause instanceof AiNotConfiguredError || cause instanceof BudgetExceededError
              ? cause.message
              : err instanceof GuardUnavailableError
                ? err.message
                : describeAiError(err);
          if (!request.signal.aborted) send(controller, { type: "error", message });
          controller.close();
          return;
        }
      }

      let streamed = "";
      let leaking = false;
      try {
        const reply = await ai.streamReply({
          context,
          history: sessionMessages(db(), session.id),
          summaries: earlierSummaries(db(), user.id, topicId),
          onText: (text) => {
            // Stop showing a reply as soon as it starts repeating the tutor's rules (S14);
            // the "done" event then replaces it.
            streamed += text;
            if (!leaking && leaksRules(streamed, TUTOR_RULES)) leaking = true;
            if (!leaking) send(controller, { type: "delta", text });
          },
          signal: request.signal,
        });
        // A reply that repeats the tutor's own rules is replaced before it is kept (S14).
        const leaked = leaksRules(reply.text, TUTOR_RULES);
        const content = leaked
          ? LEAK_REPLY
          : reply.truncated
            ? `${reply.text}\n\n*(I stopped there because the answer got long. Ask me to continue.)*`
            : reply.text;
        const saved = appendMessage(db(), user.id, topicId, "assistant", content, { sessionId: session.id });
        logUsage(db(), { feature: "tutor", model: reply.model, usage: reply.usage, studentId: user.id });
        send(controller, { type: "done", message: { id: saved.id, role: "assistant", content } });
        if (!leaked && !("review" in body.data) && hasQuizReady(reply.text)) {
          // Every objective covered: the end-of-topic quiz is next.
          markQuizPending(db(), user.id, topicId);
          send(controller, { type: "quiz_ready" });
        }
      } catch (err) {
        if (!request.signal.aborted) {
          reportError(db(), "chat.tutor", err, { requestId, studentId: user.id, level: err instanceof BudgetExceededError ? "warn" : "error" });
          send(controller, { type: "error", message: err instanceof ChatError ? err.message : describeAiError(err) });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "x-request-id": requestId },
  });
}
