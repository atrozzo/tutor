import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createMockAnthropic, MOCK_WORKING } from "../../../e2e/mock-anthropic.mjs";
import { aiUsage, quizAnswers } from "@/db/schema";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { markQuizPending } from "../progress";
import { createSubject } from "../subjects";
import { addTopic, publishTopics } from "../topics/service";
import { GRADER_SYSTEM, graderUserContent, numberSteps } from "./grade";
import { answerPhoto, savePhotoAnswer, WORKING_SYSTEM } from "./photo";
import { gradeQuiz, quizResults, runQuizGeneration, saveAnswer, startQuiz, studentQuiz, submitQuiz } from "./service";

const mock = createMockAnthropic();
let client: Anthropic;
beforeAll(async () => {
  client = new Anthropic({ apiKey: "test-key", baseURL: await mock.listen(), maxRetries: 0 });
});
afterAll(() => mock.close());
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50)]);

async function openQuiz() {
  const db = testDb();
  const [parent, luca, mia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
      { displayName: "Mia", schoolYear: "1st Year", secretKind: "pin", secret: "4321" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "Maths", cycle: "Junior Cycle", level: "Higher", notes: null });
  const topic = addTopic(db, subject.id, { title: "Quadratics", objectives: ["Solve simple quadratics", "Factorise"] });
  publishTopics(db, subject.id);
  markQuizPending(db, luca.id, topic.id);
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-photo-"));
  dirs.push(uploadsDir);
  const deps = { client: () => client, model: "claude-sonnet-5-5", uploadsDir, passMark: 70 };
  const { quiz } = startQuiz(db, luca.id, topic.id);
  await runQuizGeneration(db, quiz.id, deps);
  const questions = studentQuiz(db, luca.id, topic.id)!.questions;
  const worked = questions.find((q) => q.kind === "worked_problem")!;
  const short = questions.find((q) => q.kind === "short_answer")!;
  return { db, parent, luca, mia, topic, quiz, worked, short, deps, uploadsDir };
}

describe("worked problems answered with a photo (S32)", () => {
  it("reads the working into numbered steps, keeps the photo and saves the steps as the answer", async () => {
    const { db, luca, topic, quiz, worked, deps, uploadsDir } = await openQuiz();
    const text = await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    expect(text).toBe(MOCK_WORKING);

    const row = db.select().from(quizAnswers).where(eq(quizAnswers.questionId, worked.id)).get()!;
    expect(row.text).toBe(MOCK_WORKING);
    expect(row.photoPath).toMatch(new RegExp(`^answer-photos/${quiz.id}-${worked.id}-\\w+\\.jpg$`));
    expect(fs.readFileSync(path.join(uploadsDir, row.photoPath!))).toEqual(JPEG);
    // The student sees the steps (and that they came from a photo) when they come back.
    expect(studentQuiz(db, luca.id, topic.id)!.answers[worked.id]).toEqual({ selectedOption: null, text: MOCK_WORKING, photo: true });
    // The cost is logged against the student.
    const usage = db.select().from(aiUsage).where(eq(aiUsage.feature, "answer_photo")).all();
    expect(usage).toHaveLength(1);
    expect(usage[0].studentId).toBe(luca.id);
    // The vision request used the working prompt and an image block.
    const req = mock.requests.at(-1)!.body;
    expect(req.system).toBe(WORKING_SYSTEM);
    expect(req.messages[0].content[0].type).toBe("image");
  });

  it("the student can correct the steps; the photo stays; clearing the answer drops it", async () => {
    const { db, luca, topic, quiz, worked, deps } = await openQuiz();
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    const photoPath = db.select().from(quizAnswers).where(eq(quizAnswers.questionId, worked.id)).get()!.photoPath;
    expect(saveAnswer(db, luca.id, quiz.id, worked.id, { text: "Step 1: $x^2 = 4$\nStep 2: $x = \\pm 2$" })).toBeNull();
    expect(studentQuiz(db, luca.id, topic.id)!.answers[worked.id]).toMatchObject({ text: "Step 1: $x^2 = 4$\nStep 2: $x = \\pm 2$", photo: true });
    // Clearing hands back the photo, for the caller to delete.
    expect(saveAnswer(db, luca.id, quiz.id, worked.id, { text: "  " })).toBe(photoPath);
    expect(studentQuiz(db, luca.id, topic.id)!.answers[worked.id]).toBeUndefined();
  });

  it("a new photo replaces the old file", async () => {
    const { db, luca, quiz, worked, deps, uploadsDir } = await openQuiz();
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, PNG, deps);
    const files = fs.readdirSync(path.join(uploadsDir, "answer-photos"));
    expect(files).toHaveLength(1);
    expect(fs.readFileSync(path.join(uploadsDir, "answer-photos", files[0]))).toEqual(PNG);
  });

  it("a quiz submitted while the photo is read keeps the answer and photo it had", async () => {
    const { db, luca, quiz, worked, deps, uploadsDir } = await openQuiz();
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    const before = db.select().from(quizAnswers).where(eq(quizAnswers.questionId, worked.id)).get()!;
    const submitting = {
      ...deps,
      client: () => {
        submitQuiz(db, luca.id, quiz.id);
        return client;
      },
    };
    await expect(savePhotoAnswer(db, luca.id, quiz.id, worked.id, PNG, submitting)).rejects.toThrow(/has been submitted/);
    expect(db.select().from(quizAnswers).where(eq(quizAnswers.questionId, worked.id)).get()).toEqual(before);
    expect(fs.readdirSync(path.join(uploadsDir, "answer-photos"))).toEqual([path.basename(before.photoPath!)]);
    expect(fs.readFileSync(path.join(uploadsDir, before.photoPath!))).toEqual(JPEG);
  });

  it("only for worked problems in the student's own open quiz", async () => {
    const { db, luca, mia, quiz, worked, short, deps } = await openQuiz();
    await expect(savePhotoAnswer(db, luca.id, quiz.id, short.id, JPEG, deps)).rejects.toThrow("Photos are only for worked problems.");
    await expect(savePhotoAnswer(db, mia.id, quiz.id, worked.id, JPEG, deps)).rejects.toThrow("Question not found.");
    await expect(savePhotoAnswer(db, luca.id, quiz.id, worked.id, Buffer.from("not a photo"), deps)).rejects.toThrow(/isn't a photo/);
    submitQuiz(db, luca.id, quiz.id);
    await expect(savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps)).rejects.toThrow(/has been submitted/);
  });

  it("the photo is shown only to the student who took it and the parent", async () => {
    const { db, parent, luca, mia, quiz, worked, deps, uploadsDir } = await openQuiz();
    expect(answerPhoto(db, luca, worked.id, uploadsDir)).toBeUndefined();
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    const photoPath = db.select().from(quizAnswers).where(eq(quizAnswers.questionId, worked.id)).get()!.photoPath!;
    expect(answerPhoto(db, luca, worked.id, uploadsDir)).toEqual({ file: path.join(uploadsDir, photoPath), contentType: "image/jpeg" });
    expect(answerPhoto(db, parent, worked.id, uploadsDir)?.contentType).toBe("image/jpeg");
    expect(answerPhoto(db, mia, worked.id, uploadsDir)).toBeUndefined();
  });

  it("marking gets numbered steps marked as from a photo, and the feedback names a step", async () => {
    const { db, luca, topic, quiz, worked, deps } = await openQuiz();
    await savePhotoAnswer(db, luca.id, quiz.id, worked.id, JPEG, deps);
    submitQuiz(db, luca.id, quiz.id);
    expect(await gradeQuiz(db, quiz.id, deps)).toBe("graded");
    const grading = mock.requests.at(-1)!.body;
    expect(grading.system[0].text).toBe(GRADER_SYSTEM);
    expect(grading.messages[0].content).toContain(`<student_answer source="photo">\n${MOCK_WORKING}\n</student_answer>`);
    const result = quizResults(db, luca.id, topic.id)!.questions.find((q) => q.id === worked.id)!;
    expect(result.answer?.photo).toBe(true);
    expect(result.feedback).toContain("Step 3");
  });
});

describe("worked-problem steps for the grader", () => {
  it("numbers each line of working, keeping the student's own step labels", () => {
    expect(numberSteps("x + 2 = 5\n\n  x = 3  ")).toBe("Step 1: x + 2 = 5\nStep 2: x = 3");
    expect(numberSteps("Step 1: a\nstep 2) b")).toBe("Step 1: a\nstep 2) b");
  });

  it("typed worked problems are numbered too; short answers are left as written", () => {
    const base = { prompt: "P", maxMarks: 2, rubric: [{ criterion: "c", marks: 2 }], modelAnswer: "m" };
    const content = graderUserContent("Maths", "Q", [
      { ...base, number: 1, kind: "worked_problem", answer: "a\nb" },
      { ...base, number: 2, kind: "short_answer", answer: "a\nb" },
    ]);
    expect(content).toContain("<student_answer>\nStep 1: a\nStep 2: b\n</student_answer>");
    expect(content).toContain("<student_answer>\na\nb\n</student_answer>");
    expect(GRADER_SYSTEM).toMatch(/name the step/);
  });
});
