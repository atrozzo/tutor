import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { aiUsage, topics } from "@/db/schema";
import { createMockAnthropic } from "../../../e2e/mock-anthropic.mjs";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { saveUpload } from "../documents";
import { runExtraction } from "../extraction";
import { getSubject, createSubject } from "../subjects";
import { buildMaterial, cleanRefs, MAX_MATERIAL_CHARS, MaterialTooLargeError, sliceSources, splitBlocks } from "./blocks";
import { normalisePlan } from "./generate";
import {
  addTopic,
  deleteTopic,
  listPublishedTopicsForStudent,
  listWorkingTopics,
  mergeWithNext,
  moveTopic,
  publishedTopicCounts,
  publishTopics,
  resetInterruptedGenerations,
  runGeneration,
  startGeneration,
  TopicInputSchema,
  topicInputFromForm,
  updateTopic,
} from "./service";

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

const HISTORY = [
  "The Normans arrived in Ireland in 1169 and built motte-and-bailey castles.",
  "Medieval towns grew around markets; guilds controlled trades and prices.",
  "Monasteries kept learning alive and copied manuscripts by hand.",
  "The Plantations of Ulster changed land ownership in the seventeenth century.",
].map((p) => p + " ".repeat(10) + "Details: " + "x".repeat(220));

async function setup(material: string[] = HISTORY) {
  const db = testDb();
  const [, luca, sofia] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [
      { displayName: "Luca", schoolYear: "Year 9", secretKind: "pin", secret: "1234" },
      { displayName: "Sofia", schoolYear: "Year 10", secretKind: "pin", secret: "5678" },
    ],
  });
  const subject = createSubject(db, luca.id, { name: "History", cycle: "Key Stage 3", level: "Not tiered", notes: null });
  const uploadsDir = fs.mkdtempSync(path.join(os.tmpdir(), "tutor-topics-"));
  dirs.push(uploadsDir);
  const doc = await saveUpload(db, {
    subjectId: subject.id,
    fileName: "syllabus.txt",
    body: Readable.from([Buffer.from(material.join("\n\n"))]),
    uploadsDir,
  });
  await runExtraction(db, doc.id, uploadsDir);
  const generate = () => {
    startGeneration(db, subject.id);
    return runGeneration(db, subject.id, { client: () => client, model: "claude-sonnet-5-5" });
  };
  return { db, luca, sofia, subject, doc, generate };
}

describe("blocks", () => {
  it("splits paragraphs, merging short ones and splitting long ones", () => {
    const blocks = splitBlocks(["Short.", "Also short.", "x".repeat(2500)].join("\n\n"));
    expect(blocks[0]).toBe("Short.\n\nAlso short.");
    expect(blocks.every((b) => b.length <= 2000)).toBe(true);
    expect(blocks.join("").replace(/\n/g, "")).toContain("x".repeat(2000));
  });

  it("numbers blocks per document and refuses oversized material", () => {
    const { rendered, blocks } = buildMaterial([{ id: 7, name: 'Notes "A"', text: "One.\n\nTwo." }]);
    expect(rendered).toContain('<document id="7" name="Notes &quot;A&quot;" blocks="1">');
    expect(rendered).toContain("[d7:b0] One.");
    expect(blocks.get(7)).toHaveLength(1);
    expect(() => buildMaterial([{ id: 1, name: "big", text: "y".repeat(MAX_MATERIAL_CHARS + 1) }])).toThrow(
      MaterialTooLargeError,
    );
  });

  it("cleans references (unknown docs dropped, ranges ordered and clamped) and cuts the text", () => {
    const blocks = new Map([[1, ["a", "b", "c"]]]);
    const refs = cleanRefs(
      [
        { documentId: 1, fromBlock: 2, toBlock: 1 },
        { documentId: 1, fromBlock: 1, toBlock: 99 },
        { documentId: 9, fromBlock: 0, toBlock: 0 },
        { documentId: 1, fromBlock: 50, toBlock: 60 },
      ],
      blocks,
    );
    expect(refs).toEqual([
      { documentId: 1, fromBlock: 1, toBlock: 2 },
      { documentId: 1, fromBlock: 1, toBlock: 2 },
    ]);
    expect(sliceSources([{ documentId: 1, fromBlock: 0, toBlock: 1 }], blocks)).toBe("a\n\nb");
  });

  it("normalises a plan: trims, drops empty topics, caps objectives at 6", () => {
    const plan = normalisePlan({
      topics: [
        { title: "  Fractions ", objectives: ["a", " ", "b", "c", "d", "e", "f", "g"], sources: [] },
        { title: "", objectives: ["x"], sources: [] },
        { title: "No objectives", objectives: [], sources: [] },
      ],
    });
    expect(plan.topics).toEqual([{ title: "Fractions", objectives: ["a", "b", "c", "d", "e", "f"], sources: [] }]);
  });
});

describe("runGeneration (against a stand-in for the Claude API)", () => {
  it("creates ordered draft topics linked to the source text, and logs usage", async () => {
    const { db, subject, doc, generate } = await setup();
    expect(await generate()).toBe("done");

    const list = listWorkingTopics(db, subject.id);
    expect(list.map((t) => [t.position, t.status])).toEqual([
      [1, "draft"],
      [2, "draft"],
    ]);
    for (const t of list) {
      expect(t.objectives.length).toBeGreaterThanOrEqual(2);
      expect(t.objectives.length).toBeLessThanOrEqual(6);
      expect(t.sourceRefs[0].documentId).toBe(doc.id);
    }
    expect(list[0].sourceText).toContain("The Normans arrived");
    expect(list[1].sourceText).toContain("Plantations of Ulster");
    expect(list[0].sourceText).not.toContain("Plantations");

    expect(getSubject(db, subject.id)).toMatchObject({ topicGenStatus: "idle", topicGenError: null });
    const usage = db.select().from(aiUsage).all();
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ feature: "topics", model: "claude-sonnet-5-5", subjectId: subject.id, outputTokens: 250 });
  });

  it("sends structured-output and refusal-fallback settings with the material as numbered blocks", async () => {
    const { generate } = await setup();
    const before = mock.requests.length;
    await generate();
    const req = mock.requests[before];
    expect(req.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(req.body).toMatchObject({ model: "claude-sonnet-5-5", fallbacks: "default", output_config: { effort: "medium" } });
    expect(req.body.output_config.format.type).toBe("json_schema");
    expect(req.body.messages[0].content).toMatch(/\[d\d+:b0\] The Normans/);
    expect(req.body).not.toHaveProperty("temperature");
  });

  it("records a refusal as a failure the parent can read", async () => {
    const { db, subject, generate } = await setup(["TRIGGER_REFUSAL " + "y".repeat(300)]);
    expect(await generate()).toBe("failed");
    expect(getSubject(db, subject.id)!.topicGenError).toMatch(/declined/);
    expect(listWorkingTopics(db, subject.id)).toHaveLength(0);
  });

  it("records an API error as a failure with a friendly message", async () => {
    const { db, subject, generate } = await setup(["TRIGGER_500 " + "y".repeat(300)]);
    expect(await generate()).toBe("failed");
    expect(getSubject(db, subject.id)!.topicGenError).toBe("The AI service had a problem. Try again shortly.");
  });

  it("fails clearly when there is no readable material", async () => {
    const { db, subject, doc } = await setup();
    const { documents } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    db.update(documents).set({ extractionStatus: "needs_ocr" }).where(eq(documents.id, doc.id)).run();
    startGeneration(db, subject.id);
    expect(await runGeneration(db, subject.id, { client: () => client, model: "m" })).toBe("failed");
    expect(getSubject(db, subject.id)!.topicGenError).toMatch(/no readable material/);
  });

  it("won't start twice while running, and a restart marks it failed", async () => {
    const { db, subject } = await setup();
    expect(startGeneration(db, subject.id)).toBe(true);
    expect(startGeneration(db, subject.id)).toBe(false);
    resetInterruptedGenerations(db);
    expect(getSubject(db, subject.id)).toMatchObject({ topicGenStatus: "failed" });
  });
});

describe("publishing and student visibility", () => {
  it("students see only published topics of their own subjects", async () => {
    const { db, luca, sofia, subject, generate } = await setup();
    await generate();
    expect(listPublishedTopicsForStudent(db, luca.id, subject.id)).toEqual([]);
    expect(publishedTopicCounts(db, luca.id).get(subject.id)).toBeUndefined();

    expect(publishTopics(db, subject.id)).toBe(2);
    const visible = listPublishedTopicsForStudent(db, luca.id, subject.id);
    expect(visible.map((t) => t.position)).toEqual([1, 2]);
    expect(visible[0]).not.toHaveProperty("sourceText");
    expect(publishedTopicCounts(db, luca.id).get(subject.id)).toBe(2);

    // Sofia can't see Luca's topics even with the subject id.
    expect(listPublishedTopicsForStudent(db, sofia.id, subject.id)).toEqual([]);
  });

  it("regenerating replaces drafts and archives published topics instead of deleting them", async () => {
    const { db, luca, subject, generate } = await setup();
    await generate();
    publishTopics(db, subject.id);
    const publishedIds = listWorkingTopics(db, subject.id).map((t) => t.id);

    await generate(); // new drafts
    await generate(); // again: previous drafts replaced, not piled up
    const working = listWorkingTopics(db, subject.id);
    expect(working.every((t) => t.status === "draft")).toBe(true);
    expect(working).toHaveLength(2);

    const all = db.select().from(topics).all();
    const archived = all.filter((t) => t.status === "archived").map((t) => t.id);
    expect(archived).toEqual(publishedIds); // kept with their ids, so progress rows still point at them
    expect(listPublishedTopicsForStudent(db, luca.id, subject.id)).toEqual([]);
  });
});

describe("editing topics", () => {
  async function withTopics() {
    const ctx = await setup();
    await ctx.generate();
    const [a, b] = listWorkingTopics(ctx.db, ctx.subject.id);
    return { ...ctx, a, b };
  }

  it("validates and parses the edit form (one objective per line, bullets removed)", () => {
    const form = new FormData();
    form.set("title", " Castles ");
    form.set("objectives", "- Explain mottes\n\n• Describe baileys\n");
    expect(TopicInputSchema.parse(topicInputFromForm(form))).toEqual({
      title: "Castles",
      objectives: ["Explain mottes", "Describe baileys"],
    });
    expect(TopicInputSchema.safeParse({ title: "", objectives: [] }).success).toBe(false);
  });

  it("edits title and objectives", async () => {
    const { db, a } = await withTopics();
    const t = updateTopic(db, a.id, { title: "Norman castles", objectives: ["Explain mottes"] });
    expect(t).toMatchObject({ title: "Norman castles", objectives: ["Explain mottes"] });
  });

  it("reorders topics", async () => {
    const { db, subject, a, b } = await withTopics();
    moveTopic(db, a.id, "down");
    expect(listWorkingTopics(db, subject.id).map((t) => t.id)).toEqual([b.id, a.id]);
    moveTopic(db, a.id, "down"); // already last: no change
    moveTopic(db, a.id, "up");
    expect(listWorkingTopics(db, subject.id).map((t) => t.id)).toEqual([a.id, b.id]);
  });

  it("merges a topic with the next one", async () => {
    const { db, subject, a, b } = await withTopics();
    const merged = mergeWithNext(db, a.id);
    expect(merged.title).toBe(`${a.title} & ${b.title}`);
    expect(merged.objectives).toEqual([...a.objectives, ...b.objectives]);
    expect(merged.sourceText).toContain("Normans");
    expect(merged.sourceText).toContain("Plantations");
    expect(listWorkingTopics(db, subject.id).map((t) => t.id)).toEqual([a.id]);
    expect(() => mergeWithNext(db, a.id)).toThrow(/no topic after/);
  });

  it("deletes drafts but archives published topics", async () => {
    const { db, subject, a, b } = await withTopics();
    deleteTopic(db, a.id);
    expect(db.select().from(topics).all().map((t) => t.id)).toEqual([b.id]);

    publishTopics(db, subject.id);
    deleteTopic(db, b.id);
    expect(db.select().from(topics).all()).toEqual([expect.objectContaining({ id: b.id, status: "archived" })]);
  });

  it("adds a parent topic at the end, as a draft", async () => {
    const { db, subject } = await withTopics();
    publishTopics(db, subject.id);
    const added = addTopic(db, subject.id, { title: "Revision", objectives: ["Practise past papers"] });
    expect(added).toMatchObject({ position: 3, status: "draft", sourceText: "" });
  });
});
