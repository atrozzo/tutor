import type Anthropic from "@anthropic-ai/sdk";
import { reportError } from "@/lib/log";
import { and, asc, eq, inArray, max, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { documents, documentTexts, subjects, topics, type Topic } from "@/db/schema";
import { describeAiError } from "@/lib/ai/client";
import { logUsage } from "@/lib/ai/usage";
import { buildMaterial, cleanRefs, sliceSources, type MaterialDoc } from "./blocks";
import { normalisePlan, requestTopicPlan } from "./generate";

/** A parent-facing problem with a topic operation. */
export class TopicError extends Error {
  override name = "TopicError";
}

// ---------------------------------------------------------------- generation

/** Mark generation as running. Returns false if one is already running for this subject. */
export function startGeneration(db: Db, subjectId: number): boolean {
  const res = db
    .update(subjects)
    .set({ topicGenStatus: "running", topicGenError: null })
    .where(and(eq(subjects.id, subjectId), ne(subjects.topicGenStatus, "running")))
    .run();
  return res.changes > 0;
}

/** Text of the subject's readable files (needs-OCR and failed files are skipped). */
export function readableMaterial(db: Db, subjectId: number): MaterialDoc[] {
  return db
    .select({ id: documents.id, name: documents.originalName, text: documentTexts.text })
    .from(documents)
    .innerJoin(documentTexts, eq(documentTexts.documentId, documents.id))
    .where(and(eq(documents.subjectId, subjectId), eq(documents.extractionStatus, "done")))
    .orderBy(asc(documents.uploadedAt), asc(documents.id))
    .all();
}

/**
 * Build the topic breakdown for a subject with Claude and store it as drafts.
 * Replaces existing drafts and archives published topics (their progress is
 * kept); students see nothing new until the parent publishes.
 * Never throws: failures are recorded on the subject for the parent to see.
 */
export async function runGeneration(
  db: Db,
  subjectId: number,
  deps: { client: () => Anthropic; model: string; now?: () => Date },
): Promise<"done" | "failed"> {
  const now = deps.now ?? (() => new Date());
  try {
    const subject = db.select().from(subjects).where(eq(subjects.id, subjectId)).get();
    if (!subject) throw new TopicError("Subject not found.");
    const docs = readableMaterial(db, subjectId);
    if (docs.length === 0) {
      throw new TopicError("There's no readable material yet. Upload files and wait until their text is ready.");
    }
    const { rendered, blocks } = buildMaterial(docs);

    const { plan, usage, model } = await requestTopicPlan(deps.client(), {
      model: deps.model,
      subject: { name: subject.name, cycle: subject.cycle, level: subject.level, notes: subject.notes },
      material: rendered,
    });
    logUsage(db, { feature: "topics", model, usage, subjectId });

    const prepared = normalisePlan(plan)
      .topics.map((t) => {
        const refs = cleanRefs(t.sources, blocks);
        return { title: t.title, objectives: t.objectives, sourceRefs: refs, sourceText: sliceSources(refs, blocks) };
      })
      .filter((t) => t.sourceText.length > 0);
    if (prepared.length === 0) throw new TopicError("The AI's topics didn't point at any of the material. Try again.");

    db.transaction((tx) => {
      tx.delete(topics).where(and(eq(topics.subjectId, subjectId), eq(topics.status, "draft"))).run();
      tx.update(topics)
        .set({ status: "archived" })
        .where(and(eq(topics.subjectId, subjectId), eq(topics.status, "published")))
        .run();
      prepared.forEach((t, i) => {
        tx.insert(topics).values({ subjectId, position: i + 1, status: "draft", createdAt: now(), ...t }).run();
      });
      tx.update(subjects)
        .set({ topicGenStatus: "idle", topicGenError: null, topicsGeneratedAt: now() })
        .where(eq(subjects.id, subjectId))
        .run();
    });
    return "done";
  } catch (err) {
    reportError(db, "topics.generate", err, { level: err instanceof TopicError ? "warn" : "error" });
    db.update(subjects)
      .set({ topicGenStatus: "failed", topicGenError: describeAiError(err) })
      .where(eq(subjects.id, subjectId))
      .run();
    return "failed";
  }
}

/** On startup, a generation left "running" by a restart can't finish: mark it failed. */
export function resetInterruptedGenerations(db: Db): void {
  db.update(subjects)
    .set({ topicGenStatus: "failed", topicGenError: "The app restarted before the topics were ready. Generate them again." })
    .where(eq(subjects.topicGenStatus, "running"))
    .run();
}

// ---------------------------------------------------------------- reading

/** The parent's working list: drafts and published topics, in order. */
export function listWorkingTopics(db: Db, subjectId: number): Topic[] {
  return db
    .select()
    .from(topics)
    .where(and(eq(topics.subjectId, subjectId), inArray(topics.status, ["draft", "published"])))
    .orderBy(asc(topics.position), asc(topics.id))
    .all();
}

export function getTopic(db: Db, id: number): Topic | undefined {
  return db.select().from(topics).where(eq(topics.id, id)).get();
}

/** What a student may see: published topics of their own subject, nothing else. */
export type StudentTopic = Pick<Topic, "id" | "position" | "title" | "objectives">;

export function listPublishedTopicsForStudent(db: Db, studentId: number, subjectId: number): StudentTopic[] {
  return db
    .select({ id: topics.id, position: topics.position, title: topics.title, objectives: topics.objectives })
    .from(topics)
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(and(eq(topics.subjectId, subjectId), eq(subjects.studentId, studentId), eq(topics.status, "published")))
    .orderBy(asc(topics.position), asc(topics.id))
    .all();
}

/** Published topic counts per subject, for one student's subjects. */
export function publishedTopicCounts(db: Db, studentId: number): Map<number, number> {
  const rows = db
    .select({ subjectId: topics.subjectId })
    .from(topics)
    .innerJoin(subjects, eq(subjects.id, topics.subjectId))
    .where(and(eq(subjects.studentId, studentId), eq(topics.status, "published")))
    .all();
  const counts = new Map<number, number>();
  for (const r of rows) counts.set(r.subjectId, (counts.get(r.subjectId) ?? 0) + 1);
  return counts;
}

// ---------------------------------------------------------------- editing

export const TopicInputSchema = z.object({
  title: z.string().trim().min(1, "Enter a title").max(120, "Use 120 characters or fewer"),
  objectives: z
    .array(z.string().trim().min(1))
    .min(1, "Add at least one objective")
    .max(10, "Use 10 objectives or fewer"),
});
export type TopicInput = z.infer<typeof TopicInputSchema>;

/** Objectives are edited one per line. */
export function topicInputFromForm(form: FormData) {
  return {
    title: String(form.get("title") ?? ""),
    objectives: String(form.get("objectives") ?? "")
      .split("\n")
      .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
      .filter(Boolean),
  };
}

function mustGet(db: Db, id: number): Topic {
  const t = getTopic(db, id);
  if (!t || t.status === "archived") throw new TopicError("Topic not found.");
  return t;
}

export function updateTopic(db: Db, id: number, input: TopicInput): Topic {
  mustGet(db, id);
  return db.update(topics).set(input).where(eq(topics.id, id)).returning().get();
}

/** Swap a topic with its neighbour above or below in the working list. */
export function moveTopic(db: Db, id: number, direction: "up" | "down"): void {
  const topic = mustGet(db, id);
  const list = listWorkingTopics(db, topic.subjectId);
  const i = list.findIndex((t) => t.id === id);
  const j = direction === "up" ? i - 1 : i + 1;
  if (j < 0 || j >= list.length) return;
  db.transaction((tx) => {
    // Renumber the list so positions stay unique, with the two swapped.
    const order = list.map((t) => t.id);
    [order[i], order[j]] = [order[j], order[i]];
    order.forEach((tid, k) => tx.update(topics).set({ position: k + 1 }).where(eq(topics.id, tid)).run());
  });
}

/**
 * Merge a topic with the one after it: titles joined, objectives and material
 * combined. The second topic is deleted if it was a draft, archived if it was
 * published (so any progress on it is kept).
 */
export function mergeWithNext(db: Db, id: number): Topic {
  const topic = mustGet(db, id);
  const list = listWorkingTopics(db, topic.subjectId);
  const next = list[list.findIndex((t) => t.id === id) + 1];
  if (!next) throw new TopicError("There's no topic after this one to merge with.");
  return db.transaction((tx) => {
    const merged = tx
      .update(topics)
      .set({
        title: `${topic.title} & ${next.title}`.slice(0, 120),
        objectives: [...topic.objectives, ...next.objectives].slice(0, 10),
        sourceRefs: [...topic.sourceRefs, ...next.sourceRefs],
        sourceText: [topic.sourceText, next.sourceText].filter(Boolean).join("\n\n"),
      })
      .where(eq(topics.id, id))
      .returning()
      .get();
    removeTopicTx(tx, next);
    return merged;
  });
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function removeTopicTx(tx: Tx, topic: Topic) {
  if (topic.status === "draft") tx.delete(topics).where(eq(topics.id, topic.id)).run();
  else tx.update(topics).set({ status: "archived" }).where(eq(topics.id, topic.id)).run();
}

/** Delete a draft; archive a published topic (hidden from the student, progress kept). */
export function deleteTopic(db: Db, id: number): void {
  const topic = mustGet(db, id);
  db.transaction((tx) => removeTopicTx(tx, topic));
}

/** Parent adds a topic of their own (or from the curriculum catalogue) at the end, as a draft. */
export function addTopic(db: Db, subjectId: number, input: TopicInput, catalogueRef: string | null = null): Topic {
  const [{ last }] = db
    .select({ last: max(topics.position) })
    .from(topics)
    .where(and(eq(topics.subjectId, subjectId), inArray(topics.status, ["draft", "published"])))
    .all();
  return db
    .insert(topics)
    .values({ subjectId, position: (last ?? 0) + 1, status: "draft", sourceRefs: [], sourceText: "", catalogueRef, ...input })
    .returning()
    .get();
}

/** Make every draft topic of the subject visible to the student. Returns how many. */
export function publishTopics(db: Db, subjectId: number, now: Date = new Date()): number {
  return db
    .update(topics)
    .set({ status: "published", publishedAt: now })
    .where(and(eq(topics.subjectId, subjectId), eq(topics.status, "draft")))
    .run().changes;
}
