import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { topics, type Subject } from "@/db/schema";
import { addTopic } from "@/lib/topics/service";
import { MATHS_GCSE, MATHS_KS3 } from "./maths";
import type { Catalogue, CatalogueTopic } from "./types";

export type { Catalogue, CatalogueTopic } from "./types";

/** Every catalogue; more subjects can be added here. */
export const CATALOGUES: Catalogue[] = [MATHS_KS3, MATHS_GCSE];

/** Topics can have at most this many objectives (the topic editor's limit). */
const MAX_OBJECTIVES = 10;

/** The catalogue for a subject: same stage, and a subject name such as "Maths" or "GCSE Mathematics". */
export function catalogueFor(subject: Pick<Subject, "name" | "cycle">): Catalogue | undefined {
  const words = subject.name.toLowerCase().split(/[^a-z]+/);
  return CATALOGUES.find((c) => c.stage === subject.cycle && c.matches.some((m) => words.includes(m)));
}

/**
 * The catalogue's topics for a tier. Foundation leaves out Higher-only objectives,
 * and topics that are Higher-only altogether; Higher and Not tiered get everything.
 */
export function topicsForTier(catalogue: Catalogue, tier: Subject["level"]): CatalogueTopic[] {
  if (!catalogue.tiered || tier !== "Foundation") return catalogue.topics;
  return catalogue.topics
    .map((t) => ({ ...t, objectives: t.objectives.filter((obj) => !obj.higherOnly) }))
    .filter((t) => t.objectives.length > 0);
}

/** Whether every objective of a topic is Higher tier only. */
export function higherOnly(topic: CatalogueTopic): boolean {
  return topic.objectives.every((obj) => obj.higherOnly);
}

export const catalogueRef = (catalogue: Catalogue, topic: CatalogueTopic) => `${catalogue.id}/${topic.id}`;

/** Catalogue refs already in the subject's working list (drafts and published topics). */
export function importedRefs(db: Db, subjectId: number): Set<string> {
  const rows = db
    .select({ ref: topics.catalogueRef })
    .from(topics)
    .where(and(eq(topics.subjectId, subjectId), inArray(topics.status, ["draft", "published"]), isNotNull(topics.catalogueRef)))
    .all();
  return new Set(rows.map((r) => r.ref!));
}

/**
 * Add the chosen catalogue topics to a subject as drafts, in catalogue order, with the
 * objectives for the subject's tier. Topics already added are skipped. Returns how many were added.
 */
export function addCatalogueTopics(db: Db, subject: Pick<Subject, "id" | "name" | "cycle" | "level">, topicIds: string[]): number {
  const catalogue = catalogueFor(subject);
  if (!catalogue) return 0;
  const wanted = new Set(topicIds);
  const already = importedRefs(db, subject.id);
  const chosen = topicsForTier(catalogue, subject.level).filter((t) => wanted.has(t.id) && !already.has(catalogueRef(catalogue, t)));
  // One transaction (same connection), so a failure adds none of them.
  db.transaction(() => {
    for (const t of chosen) {
      addTopic(db, subject.id, { title: t.title, objectives: t.objectives.slice(0, MAX_OBJECTIVES).map((obj) => obj.text) }, catalogueRef(catalogue, t));
    }
  });
  return chosen.length;
}

/** The catalogue a topic came from, for showing its source. */
export function catalogueOfRef(ref: string | null): Catalogue | undefined {
  return ref ? CATALOGUES.find((c) => ref.startsWith(`${c.id}/`)) : undefined;
}
