import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic, MOCK_TUTOR_REPLY } from "../../e2e/mock-anthropic.mjs";
import { HELP_KINDS, HELP_REQUESTS } from "./helpRequests";
import { QUIZ_READY_MARKER } from "./lessonMarkers";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import {
  appendMessage,
  getTutorContext,
  historyToMessages,
  HISTORY_LIMIT,
  lastMessage,
  LESSON_KICKOFF,
  listChat,
  REFUSAL_REPLY,
  streamTutorReply,
  topicContextBlock,
  TUTOR_RULES,
} from "./chat";
import { createSubject, setSubjectArchived } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());

async function setup() {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: "Exam in June" });
  const topic = addTopic(db, subject.id, { title: "Energy", objectives: ["Define kinetic energy", "Use E = ½mv²"] });
  publishTopics(db, subject.id);
  return { db, luca, sofia, subject, topic };
}

describe("tutor context", () => {
  it("is only available for the student's own published topics in active subjects", async () => {
    const { db, luca, sofia, subject, topic } = await setup();
    const ctx = getTutorContext(db, luca.id, topic.id)!;
    expect(ctx).toMatchObject({ studentName: "Luca", schoolYear: "3rd Year", subjectName: "Science", topicTitle: "Energy", parentNotes: "Exam in June" });
    expect(getTutorContext(db, sofia.id, topic.id)).toBeUndefined();

    const draft = addTopic(db, subject.id, { title: "Draft", objectives: ["x"] });
    expect(getTutorContext(db, luca.id, draft.id)).toBeUndefined();
    setSubjectArchived(db, subject.id, true);
    expect(getTutorContext(db, luca.id, topic.id)).toBeUndefined();
  });

  it("puts objectives and material in tagged blocks, with a note when there's no material", async () => {
    const { db, luca, topic } = await setup();
    const block = topicContextBlock(getTutorContext(db, luca.id, topic.id)!);
    expect(block).toContain("<objectives>\n- Define kinetic energy\n- Use E = ½mv²\n</objectives>");
    expect(block).toContain("No material for this topic");
    expect(block).toContain("Parent's notes for the tutor: Exam in June");
  });
});

describe("history", () => {
  it("stores messages per student and topic, in order", async () => {
    const { db, luca, sofia, topic } = await setup();
    appendMessage(db, luca.id, topic.id, "user", "Hi");
    appendMessage(db, luca.id, topic.id, "assistant", "Hello!");
    appendMessage(db, sofia.id, topic.id, "user", "Not Luca's");
    expect(listChat(db, luca.id, topic.id).map((m) => m.content)).toEqual(["Hi", "Hello!"]);
    expect(lastMessage(db, luca.id, topic.id)?.role).toBe("assistant");
  });

  it("replays recent turns as plain text, always starting with the student", () => {
    const mk = (id: number, role: "user" | "assistant") => ({ id, role, content: `${role}${id}`, studentId: 1, topicId: 1, createdAt: new Date(), hidden: false, sessionId: null });
    const long = Array.from({ length: HISTORY_LIMIT + 5 }, (_, i) => mk(i, i % 2 === 0 ? "user" : "assistant"));
    const msgs = historyToMessages(long);
    expect(msgs.length).toBeLessThanOrEqual(HISTORY_LIMIT);
    expect(msgs[0].role).toBe("user");
    expect(msgs.every((m) => typeof m.content === "string")).toBe(true);
    expect(historyToMessages([mk(1, "assistant")])).toEqual([]);
  });
});

describe("streamTutorReply (against a stand-in for the Claude API)", () => {
  it("streams the reply in pieces and returns the full text and usage", async () => {
    const { db, luca, topic } = await setup();
    appendMessage(db, luca.id, topic.id, "user", "What is kinetic energy?");
    const pieces: string[] = [];
    const reply = await streamTutorReply(client, {
      model: "claude-sonnet-5-5",
      context: getTutorContext(db, luca.id, topic.id)!,
      history: listChat(db, luca.id, topic.id),
      onText: (t) => pieces.push(t),
    });
    expect(pieces.length).toBeGreaterThan(5);
    expect(pieces.join("")).toBe(MOCK_TUTOR_REPLY("What is kinetic energy?"));
    expect(reply).toMatchObject({ text: MOCK_TUTOR_REPLY("What is kinetic energy?"), truncated: false, refused: false });
    expect(reply.usage.output_tokens).toBeGreaterThan(0);
  });

  it("sends fixed rules, cached topic context, text-only history and the fallback settings", async () => {
    const { db, luca, topic } = await setup();
    appendMessage(db, luca.id, topic.id, "user", "Hi");
    appendMessage(db, luca.id, topic.id, "assistant", "Hello! Ready?");
    appendMessage(db, luca.id, topic.id, "user", "Yes");
    const before = mock.requests.length;
    await streamTutorReply(client, {
      model: "claude-sonnet-5-5",
      context: getTutorContext(db, luca.id, topic.id)!,
      history: listChat(db, luca.id, topic.id),
      onText: () => {},
    });
    const { body, headers } = mock.requests[before];
    expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({ stream: true, model: "claude-sonnet-5-5", fallbacks: "default", output_config: { effort: "low" } });
    expect(body.system[0]).toEqual({ type: "text", text: TUTOR_RULES });
    expect(body.system[1].cache_control).toEqual({ type: "ephemeral" });
    expect(body.system[1].text).toContain("<topic>Energy</topic>");
    expect(body.messages).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello! Ready?" },
      { role: "user", content: "Yes" },
    ]);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("thinking");
  });

  it("turns a refusal into a friendly reply that steers back to the topic", async () => {
    const { db, luca, topic } = await setup();
    appendMessage(db, luca.id, topic.id, "user", "TRIGGER_REFUSAL please");
    const reply = await streamTutorReply(client, {
      model: "m",
      context: getTutorContext(db, luca.id, topic.id)!,
      history: listChat(db, luca.id, topic.id),
      onText: () => {},
    });
    expect(reply).toMatchObject({ text: REFUSAL_REPLY, refused: true });
  });

  it("raises SDK errors so the route can describe them", async () => {
    const { db, luca, topic } = await setup();
    appendMessage(db, luca.id, topic.id, "user", "TRIGGER_FAIL_THEN_OK unit");
    await expect(
      streamTutorReply(client, {
        model: "m",
        context: getTutorContext(db, luca.id, topic.id)!,
        history: listChat(db, luca.id, topic.id),
        onText: () => {},
      }),
    ).rejects.toBeInstanceOf(Anthropic.InternalServerError);
  });
});

describe("lesson flow (S09)", () => {
  it("the tutor rules describe the lesson: intro, objectives in order, checks, adapting, quiz, staying accurate", () => {
    for (const phrase of [
      "[Lesson start]",
      "list the learning objectives as a numbered list",
      "Teach the objectives in order",
      "ask one quick check question",
      "explain the point a different way",
      "ready for the end-of-topic quiz",
      QUIZ_READY_MARKER,
      "That isn't in your course material for this topic",
      "Don't invent facts",
      "at the level of the student's year, cycle and subject level",
    ]) {
      expect(TUTOR_RULES).toContain(phrase);
    }
    expect(TUTOR_RULES).toContain("Never use \\( \\) or \\[ \\].");
  });

  it("the hidden kick-off is stored but marked hidden, and the intro uses the topic's objectives", async () => {
    const { db, luca, topic } = await setup();
    const kickoff = appendMessage(db, luca.id, topic.id, "user", LESSON_KICKOFF, { hidden: true });
    expect(kickoff.hidden).toBe(true);
    expect(appendMessage(db, luca.id, topic.id, "user", "visible").hidden).toBe(false);

    const reply = await streamTutorReply(client, {
      model: "m",
      context: getTutorContext(db, luca.id, topic.id)!,
      history: [kickoff],
      onText: () => {},
    });
    expect(reply.text).toContain("Hi Luca!");
    expect(reply.text).toContain("1. Define kinetic energy\n2. Use E = ½mv²");
  });
});

describe("help requests (S10)", () => {
  it("offers the four help buttons with distinct sentences", () => {
    expect(HELP_KINDS.map((k) => HELP_REQUESTS[k].label)).toEqual(["Explain again", "Simpler please", "Give me an example", "Hint"]);
    expect(new Set(HELP_KINDS.map((k) => HELP_REQUESTS[k].message)).size).toBe(4);
  });

  it("the tutor rules say how to answer each help sentence, with hints before solutions", () => {
    for (const k of HELP_KINDS) expect(TUTOR_RULES).toContain(`"${HELP_REQUESTS[k].message}"`);
    expect(TUTOR_RULES).toContain("give one small hint towards the question or problem being worked on, not the answer");
    expect(TUTOR_RULES).toContain("Only give the full solution after they've had hints and tried");
    expect(TUTOR_RULES).toContain("The student can ask questions at any time");
  });
});
