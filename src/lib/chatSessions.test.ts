import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { anthropicChat } from "@/lib/ai/chatAi";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb } from "@/db/client";
import { runMigrations } from "@/db/migrate";
import { aiUsage, chatSessions } from "@/db/schema";
import { testDb } from "@/test/db";
import { createMockAnthropic } from "../../e2e/mock-anthropic.mjs";
import { AiNotConfiguredError } from "./ai/client";
import { createInitialAccounts } from "./auth/accounts";
import { appendMessage, getTutorContext, systemBlocks } from "./chat";
import {
  earlierSummaries,
  fallbackSummary,
  needsRollover,
  openSession,
  rollOver,
  SESSION_GAP_MS,
  SESSION_MAX_MESSAGES,
  sessionMessages,
  sessionsWithMessages,
  SUMMARY_LIMIT,
  type SummaryDeps,
} from "./chatSessions";
import { createSubject } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

const mock = createMockAnthropic();
let deps: SummaryDeps;
beforeAll(async () => {
  const client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
  deps = { complete: anthropicChat(() => client, { tutor: "claude-sonnet-5-5", guard: "claude-haiku-5-5" }).complete };
});
afterAll(() => mock.close());

async function setup() {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
  const topic = addTopic(db, subject.id, { title: "Cells", objectives: ["Explain what a cell is", "Name the parts of a cell"] });
  publishTopics(db, subject.id);
  const input = { studentId: luca.id, topicId: topic.id, topicTitle: "Cells", objectives: topic.objectives };
  const say = (sessionId: number, role: "user" | "assistant", content: string) =>
    appendMessage(db, luca.id, topic.id, role, content, { sessionId });
  return { db, luca, topic, input, say };
}

const at = (h: number) => new Date(Date.UTC(2026, 10, 10, h));

describe("sessions", () => {
  it("there is one open session per student and topic", async () => {
    const { db, luca, topic } = await setup();
    const a = openSession(db, luca.id, topic.id);
    expect(openSession(db, luca.id, topic.id).id).toBe(a.id);
    expect(a.endedAt).toBeNull();
  });

  it("rolls over after a 3-hour break or at 60 messages, never for an empty or hidden-only session", async () => {
    const { db, luca, topic, say } = await setup();
    const s = openSession(db, luca.id, topic.id);
    expect(needsRollover([], at(10))).toBe(false);

    appendMessage(db, luca.id, topic.id, "user", "[Lesson start]", { hidden: true, sessionId: s.id });
    expect(needsRollover(sessionMessages(db, s.id), new Date(Date.now() + SESSION_GAP_MS * 2))).toBe(false);

    say(s.id, "user", "Hi");
    const msgs = sessionMessages(db, s.id);
    const lastAt = msgs[msgs.length - 1].createdAt.getTime();
    expect(needsRollover(msgs, new Date(lastAt + SESSION_GAP_MS - 1000))).toBe(false);
    expect(needsRollover(msgs, new Date(lastAt + SESSION_GAP_MS))).toBe(true);

    for (let i = msgs.length; i < SESSION_MAX_MESSAGES; i++) say(s.id, i % 2 ? "assistant" : "user", `m${i}`);
    expect(needsRollover(sessionMessages(db, s.id), new Date(lastAt + 1000))).toBe(true);
  });

  it("rolling over summarises and closes the session, then opens a new one", async () => {
    const { db, topic, input, say, luca } = await setup();
    const first = openSession(db, luca.id, topic.id);
    say(first.id, "user", "What is a cell?");
    say(first.id, "assistant", "A cell is the smallest unit of life.");

    const second = await rollOver(db, deps, input, at(12));
    expect(second.id).not.toBe(first.id);
    const closed = db.select().from(chatSessions).all().find((s) => s.id === first.id)!;
    expect(closed.endedAt).toEqual(at(12));
    expect(closed.summary).toBe('- Covered: Explain what a cell is\n- Last thing the student said: "What is a cell?"\n- Next: continue with the following objective');
    expect(openSession(db, luca.id, topic.id).id).toBe(second.id);
    expect(db.select().from(aiUsage).all().map((u) => u.feature)).toEqual(["summary"]);
  });

  it("the summary request uses the fast model and the transcript (visible messages only)", async () => {
    const { db, topic, input, say, luca } = await setup();
    const s = openSession(db, luca.id, topic.id);
    appendMessage(db, luca.id, topic.id, "user", "[Lesson start] secret kick-off", { hidden: true, sessionId: s.id });
    say(s.id, "assistant", "Welcome!");
    say(s.id, "user", "Thanks");
    const before = mock.requests.length;
    await rollOver(db, deps, input);
    const { body } = mock.requests[before];
    expect(body.model).toBe("claude-haiku-5-5");
    expect(body.stream).toBeUndefined();
    expect(body.messages[0].content).toContain("Tutor: Welcome!\n\nStudent: Thanks");
    expect(body.messages[0].content).not.toContain("secret kick-off");
  });

  it("there's nothing to close when the open session has no visible messages", async () => {
    const { db, topic, input, luca } = await setup();
    const s = openSession(db, luca.id, topic.id);
    const before = mock.requests.length;
    expect((await rollOver(db, deps, input)).id).toBe(s.id);
    expect(mock.requests.length).toBe(before); // no summary request for an empty session
  });

  it("falls back to the last messages when the AI summary isn't available", async () => {
    const { db, topic, input, say, luca } = await setup();
    const s = openSession(db, luca.id, topic.id);
    say(s.id, "user", "What is a nucleus?");
    await rollOver(db, { complete: anthropicChat(() => { throw new AiNotConfiguredError(); }, { tutor: "m", guard: "m" }).complete }, input);
    const closed = db.select().from(chatSessions).all().find((x) => x.id === s.id)!;
    expect(closed.summary).toBe(fallbackSummary(sessionMessages(db, s.id)));
    expect(closed.summary).toContain("Student: What is a nucleus?");
  });

  it("gives the tutor the last few summaries, oldest first", async () => {
    const { db, topic, input, say, luca } = await setup();
    for (let i = 0; i < SUMMARY_LIMIT + 2; i++) {
      say(openSession(db, luca.id, topic.id).id, "user", `question ${i}`);
      await rollOver(db, deps, input, at(i));
    }
    const notes = earlierSummaries(db, luca.id, topic.id);
    expect(notes).toHaveLength(SUMMARY_LIMIT);
    expect(notes[0].summary).toContain("question 2");
    expect(notes[SUMMARY_LIMIT - 1].summary).toContain(`question ${SUMMARY_LIMIT + 1}`);
    expect(sessionsWithMessages(db, luca.id, topic.id)).toHaveLength(SUMMARY_LIMIT + 3);
  });

  it("puts earlier-session notes after the topic and caches the last system block", async () => {
    const { db, luca, topic } = await setup();
    const ctx = getTutorContext(db, luca.id, topic.id)!;
    const without = systemBlocks(ctx, []);
    expect(without).toHaveLength(2);
    expect(without[1].cache_control).toEqual({ type: "ephemeral" });

    const withNotes = systemBlocks(ctx, [{ endedAt: at(9), summary: "- Covered: cells" }]);
    expect(withNotes).toHaveLength(3);
    expect(withNotes[1].cache_control).toBeUndefined();
    expect(withNotes[2].cache_control).toEqual({ type: "ephemeral" });
    expect(withNotes[2].text).toBe("<previous_sessions>\nSession ended 10 Nov:\n- Covered: cells\n</previous_sessions>");
  });
});

describe("migration 0009", () => {
  it("puts existing conversations into one open session per student and topic", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-mig-"));
    try {
      // Migrate up to 0008 (before sessions existed) and write old-style messages.
      const partial = path.join(dir, "drizzle");
      fs.cpSync(path.resolve("drizzle"), partial, { recursive: true });
      const journalFile = path.join(partial, "meta", "_journal.json");
      const journal = JSON.parse(fs.readFileSync(journalFile, "utf8"));
      const full = structuredClone(journal);
      // Stop at 0008: drop 0009 and every later migration (Drizzle applies by order/timestamp).
      journal.entries = journal.entries.filter((e: { idx: number }) => e.idx < 9);
      fs.writeFileSync(journalFile, JSON.stringify(journal));

      const db = openDb(path.join(dir, "old.sqlite"));
      runMigrations(db, partial);
      const sql = db.$client;
      sql.prepare("insert into users (role, display_name, secret_kind, secret_hash) values ('student','Luca','pin','x')").run();
      sql.prepare("insert into subjects (student_id, name, cycle, level) values (1,'S','Junior Cycle','Higher')").run();
      sql.prepare("insert into topics (subject_id, position, title, objectives, source_refs, source_text, status) values (1,1,'T','[]','[]','','published'), (1,2,'U','[]','[]','','published')").run();
      const ins = sql.prepare("insert into chat_messages (student_id, topic_id, role, content) values (1, ?, ?, ?)");
      ins.run(1, "user", "a");
      ins.run(1, "assistant", "b");
      ins.run(2, "user", "c");

      // Now apply 0009.
      fs.writeFileSync(journalFile, JSON.stringify(full));
      runMigrations(db, partial);
      const sessions = sql.prepare("select id, topic_id, ended_at from chat_sessions order by id").all() as { id: number; topic_id: number; ended_at: null }[];
      expect(sessions.map((s) => [s.topic_id, s.ended_at])).toEqual([
        [1, null],
        [2, null],
      ]);
      const msgs = sql.prepare("select topic_id, session_id from chat_messages order by id").all() as { topic_id: number; session_id: number }[];
      expect(msgs.map((m) => m.session_id)).toEqual([sessions[0].id, sessions[0].id, sessions[1].id]);
      sql.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
