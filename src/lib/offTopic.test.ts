import { describe, expect, it } from "vitest";
import { fakeMessage, testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { appendMessage, historyToMessages } from "./chat";
import { listFlaggedMessages } from "./flags";
import { recordVerdict } from "./guard";
import { OFF_TOPIC_STREAK, offTopicStreak, redirectText, visibleToTutor } from "./offTopic";
import { createSubject } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

describe("redirect text", () => {
  it("is the fixed short reply naming the subject and topic", () => {
    expect(redirectText("Science", "Photosynthesis", 1)).toBe("Let's stay on Science — ask me about Photosynthesis.");
    expect(redirectText("Science", "Photosynthesis", OFF_TOPIC_STREAK - 1)).toBe(
      "Let's stay on Science — ask me about Photosynthesis.",
    );
  });

  it(`adds a gentle reminder of the goal after ${OFF_TOPIC_STREAK} in a row`, () => {
    const text = redirectText("Science", "Photosynthesis", OFF_TOPIC_STREAK);
    expect(text.startsWith("Let's stay on Science — ask me about Photosynthesis.\n\n")).toBe(true);
    expect(text).toContain("your goal right now is to learn **Photosynthesis** and get ready for the quiz");
  });
});

describe("off-topic streak", () => {
  const user = (id: number, verdict: "on_topic" | "off_topic") => fakeMessage({ id, role: "user", guardVerdict: verdict });
  const redirect = (id: number) => fakeMessage({ id, role: "assistant", fromApp: true });
  const tutor = (id: number) => fakeMessage({ id, role: "assistant" });

  it("counts off-topic messages in a row; app redirects don't break the run", () => {
    expect(offTopicStreak([])).toBe(0);
    expect(offTopicStreak([user(1, "off_topic")])).toBe(1);
    expect(offTopicStreak([user(1, "off_topic"), redirect(2), user(3, "off_topic"), redirect(4), user(5, "off_topic")])).toBe(3);
  });

  it("an on-topic message or a tutor reply ends the run", () => {
    expect(offTopicStreak([user(1, "off_topic"), redirect(2), user(3, "on_topic"), tutor(4), user(5, "off_topic")])).toBe(1);
    expect(offTopicStreak([user(1, "off_topic"), tutor(2), user(3, "off_topic")])).toBe(1);
  });
});

describe("what the tutor model sees", () => {
  it("leaves out off-topic messages and the app's redirects", () => {
    const history = [
      fakeMessage({ id: 1, role: "user", content: "What is a leaf?", guardVerdict: "on_topic" }),
      fakeMessage({ id: 2, role: "assistant", content: "A leaf is..." }),
      fakeMessage({ id: 3, role: "user", content: "Who won the match?", guardVerdict: "off_topic" }),
      fakeMessage({ id: 4, role: "assistant", content: "Let's stay on Science — ask me about Leaves.", fromApp: true }),
      fakeMessage({ id: 5, role: "user", content: "Why are leaves green?", guardVerdict: "on_topic" }),
    ];
    expect(history.filter(visibleToTutor).map((m) => m.id)).toEqual([1, 2, 5]);
    expect(historyToMessages(history)).toEqual([
      { role: "user", content: "What is a leaf?" },
      { role: "assistant", content: "A leaf is..." },
      { role: "user", content: "Why are leaves green?" },
    ]);
  });
});

describe("flagged-message log", () => {
  it("lists off-topic, unsafe and well-being messages per student, newest first, with context", async () => {
    const db = testDb();
    const [, luca, sofia] = await createInitialAccounts(db, {
      parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
      students: [
        { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
        { displayName: "Sofia", schoolYear: "5th Year", secretKind: "pin", secret: "5678" },
      ],
    });
    const science = createSubject(db, luca.id, { name: "Science", cycle: "Junior Cycle", level: "Higher", notes: null });
    const biology = createSubject(db, sofia.id, { name: "Biology", cycle: "Leaving Cert", level: "Higher", notes: null });
    const leaves = addTopic(db, science.id, { title: "Leaves", objectives: ["x"] });
    const cells = addTopic(db, biology.id, { title: "Cells", objectives: ["y"] });
    publishTopics(db, science.id);
    publishTopics(db, biology.id);

    const say = (studentId: number, topicId: number, content: string, verdict: "on_topic" | "off_topic" | "unsafe" | "wellbeing") => {
      const m = appendMessage(db, studentId, topicId, "user", content);
      recordVerdict(db, m.id, { verdict, reason: `${verdict} reason`, ms: 100 });
    };
    say(luca.id, leaves.id, "What is a leaf?", "on_topic");
    say(luca.id, leaves.id, "Who won the match?", "off_topic");
    say(luca.id, leaves.id, "I feel awful", "wellbeing");
    say(sofia.id, cells.id, "Play a game with me", "off_topic");
    appendMessage(db, luca.id, leaves.id, "assistant", "Let's stay on Science — ask me about Leaves.", { fromApp: true });

    const all = listFlaggedMessages(db);
    expect(all.map((f) => [f.studentName, f.content, f.verdict])).toEqual([
      ["Sofia", "Play a game with me", "off_topic"],
      ["Luca", "I feel awful", "wellbeing"],
      ["Luca", "Who won the match?", "off_topic"],
    ]);
    expect(all[2]).toMatchObject({ subjectName: "Science", topicTitle: "Leaves", reason: "off_topic reason" });

    expect(listFlaggedMessages(db, { studentId: luca.id, verdicts: ["off_topic"] }).map((f) => f.content)).toEqual([
      "Who won the match?",
    ]);
  });
});
