import { z } from "zod";
import { db } from "@/db";
import { describeAiError, getAnthropic } from "@/lib/ai/client";
import { logUsage } from "@/lib/ai/usage";
import { readSessionUser } from "@/lib/auth/dal";
import {
  appendMessage,
  ChatError,
  getTutorContext,
  lastMessage,
  LESSON_KICKOFF,
  listChat,
  MAX_MESSAGE_CHARS,
  streamTutorReply,
} from "@/lib/chat";
import { loadEnv } from "@/lib/env";
import { HELP_KINDS, HELP_REQUESTS, type HelpKind } from "@/lib/helpRequests";
import { hasQuizReady } from "@/lib/lessonMarkers";
import { markQuizPending, startTopic } from "@/lib/progress";

const Body = z.union([
  z.object({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) }),
  z.object({ retry: z.literal(true) }),
  z.object({ start: z.literal(true) }),
  z.object({ help: z.enum(HELP_KINDS as [HelpKind, ...HelpKind[]]) }),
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
  const user = await readSessionUser();
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (user.role !== "student") return Response.json({ error: "Only students chat with the tutor." }, { status: 403 });

  const topicId = Number((await ctx.params).id);
  const context = Number.isInteger(topicId) ? getTutorContext(db(), user.id, topicId) : undefined;
  if (!context) return Response.json({ error: "Topic not found." }, { status: 404 });

  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return Response.json({ error: `Write a message of up to ${MAX_MESSAGE_CHARS} characters.` }, { status: 400 });
  }

  let userMessage: ReturnType<typeof appendMessage> | undefined;
  if ("message" in body.data) {
    userMessage = appendMessage(db(), user.id, topicId, "user", body.data.message);
  } else if ("help" in body.data) {
    // A help button: the server chooses the wording the tutor rules expect.
    if (!lastMessage(db(), user.id, topicId)) return Response.json({ error: "Start the lesson first." }, { status: 409 });
    userMessage = appendMessage(db(), user.id, topicId, "user", HELP_REQUESTS[body.data.help].message);
  } else if ("start" in body.data) {
    // The lesson intro: only for a brand-new conversation. The kick-off turn is hidden.
    if (lastMessage(db(), user.id, topicId)) return Response.json({ error: "The lesson has already started." }, { status: 409 });
    appendMessage(db(), user.id, topicId, "user", LESSON_KICKOFF, { hidden: true });
  } else if (lastMessage(db(), user.id, topicId)?.role !== "user") {
    return Response.json({ error: "There's nothing to retry." }, { status: 409 });
  }
  startTopic(db(), user.id, topicId); // records activity for Continue

  const encoder = new TextEncoder();
  const send = (controller: ReadableStreamDefaultController, event: ChatEvent) =>
    controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));

  const stream = new ReadableStream({
    async start(controller) {
      if (userMessage) send(controller, { type: "user", message: { id: userMessage.id, role: "user", content: userMessage.content } });
      try {
        const reply = await streamTutorReply(getAnthropic(), {
          model: loadEnv().TUTOR_MODEL,
          context,
          history: listChat(db(), user.id, topicId),
          onText: (text) => send(controller, { type: "delta", text }),
          signal: request.signal,
        });
        const content = reply.truncated ? `${reply.text}\n\n*(I stopped there because the answer got long. Ask me to continue.)*` : reply.text;
        const saved = appendMessage(db(), user.id, topicId, "assistant", content);
        logUsage(db(), { feature: "tutor", model: reply.model, usage: reply.usage, studentId: user.id });
        send(controller, { type: "done", message: { id: saved.id, role: "assistant", content } });
        if (hasQuizReady(reply.text)) {
          // Every objective covered: the end-of-topic quiz is next.
          markQuizPending(db(), user.id, topicId);
          send(controller, { type: "quiz_ready" });
        }
      } catch (err) {
        if (!request.signal.aborted) {
          send(controller, { type: "error", message: err instanceof ChatError ? err.message : describeAiError(err) });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
