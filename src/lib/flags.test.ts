import { describe, expect, it } from "vitest";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "./auth/accounts";
import { appendMessage } from "./chat";
import { acknowledgeFlag, flagCounts, listFlaggedMessages, unacknowledgedWellbeing } from "./flags";
import { recordVerdict } from "./guard";
import { createSubject } from "./subjects";
import { addTopic, publishTopics } from "./topics/service";

async function setup() {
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
    recordVerdict(db, m.id, { verdict, reason: `${verdict} reason`, ms: 1 });
    return m;
  };
  const sad = say(luca.id, leaves.id, "I feel awful", "wellbeing");
  say(luca.id, leaves.id, "Who won the match?", "off_topic");
  const fine = say(luca.id, leaves.id, "fine thanks", "on_topic");
  say(sofia.id, cells.id, "how to make a weapon", "unsafe");
  const lonely = say(sofia.id, cells.id, "nobody talks to me", "wellbeing");
  const reply = appendMessage(db, luca.id, leaves.id, "assistant", "Glad to hear it!");
  return { db, luca, sofia, sad, lonely, fine, reply };
}

describe("flagged messages log (S25)", () => {
  it("filters by child and type", async () => {
    const { db, luca, sofia } = await setup();
    expect(listFlaggedMessages(db).map((f) => f.content)).toEqual(["nobody talks to me", "how to make a weapon", "Who won the match?", "I feel awful"]);
    expect(listFlaggedMessages(db, { studentId: luca.id }).map((f) => f.verdict)).toEqual(["off_topic", "wellbeing"]);
    expect(listFlaggedMessages(db, { verdicts: ["unsafe"] }).map((f) => f.studentName)).toEqual(["Sofia"]);
    expect(flagCounts(db)).toEqual({ wellbeing: 2, unsafe: 1, off_topic: 1 });
    expect(flagCounts(db, sofia.id)).toEqual({ wellbeing: 1, unsafe: 1, off_topic: 0 });
  });

  it("well-being flags stay in the alerts until the parent marks them as seen", async () => {
    const { db, luca, sad, lonely } = await setup();
    expect(unacknowledgedWellbeing(db).map((f) => f.id)).toEqual([lonely.id, sad.id]);
    expect(unacknowledgedWellbeing(db, luca.id).map((f) => f.id)).toEqual([sad.id]);

    const at = new Date("2026-11-12T18:00:00Z");
    expect(acknowledgeFlag(db, sad.id, at)).toBe(true);
    expect(acknowledgeFlag(db, sad.id, at)).toBe(false); // already seen
    expect(unacknowledgedWellbeing(db).map((f) => f.id)).toEqual([lonely.id]);
    // Still in the log, with when it was seen.
    expect(listFlaggedMessages(db, { verdicts: ["wellbeing"] }).find((f) => f.id === sad.id)?.acknowledgedAt).toEqual(at);
  });

  it("only flagged student messages can be acknowledged", async () => {
    const { db, fine, reply } = await setup();
    expect(acknowledgeFlag(db, fine.id)).toBe(false); // on-topic
    expect(acknowledgeFlag(db, reply.id)).toBe(false); // the tutor's reply
    expect(acknowledgeFlag(db, 9999)).toBe(false); // doesn't exist
    expect(listFlaggedMessages(db).some((f) => f.content === "fine thanks")).toBe(false);
  });
});
