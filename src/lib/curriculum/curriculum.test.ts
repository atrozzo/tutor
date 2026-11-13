import { describe, expect, it } from "vitest";
import { testDb } from "@/test/db";
import { createInitialAccounts } from "../auth/accounts";
import { createSubject } from "../subjects";
import { eq, sql } from "drizzle-orm";
import { topics } from "@/db/schema";
import { listWorkingTopics, publishTopics, TopicInputSchema } from "../topics/service";
import { addCatalogueTopics, CATALOGUES, catalogueFor, higherOnly, importedRefs, topicsForTier } from ".";
import { MATHS_GCSE, MATHS_KS3 } from "./maths";

describe("catalogue content", () => {
  it.each(CATALOGUES.map((c) => [c.id, c] as const))("%s fits the topic editor's limits and has a source and licence", (_id, c) => {
    const ids = c.topics.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of c.topics) {
      expect(t.id).toMatch(/^[a-z0-9-]{1,80}$/);
      expect(t.title.length).toBeGreaterThan(0);
      expect(t.title.length).toBeLessThanOrEqual(120);
      expect(t.strand.length).toBeGreaterThan(0);
      expect(t.objectives.length).toBeGreaterThan(0);
      expect(t.objectives.length).toBeLessThanOrEqual(10);
      for (const obj of t.objectives) expect(obj.text.trim()).toBe(obj.text);
      for (const tier of ["Foundation", "Higher"] as const) {
        const tt = topicsForTier(c, tier).find((x) => x.id === t.id);
        if (tt) expect(TopicInputSchema.safeParse({ title: tt.title, objectives: tt.objectives.map((o) => o.text) }).success).toBe(true);
      }
    }
    expect(c.source.url).toMatch(/^https:\/\/www\.gov\.uk\//);
    expect(c.licence.name).toBe("Open Government Licence v3.0");
  });

  it("covers every strand of the curriculum; only GCSE has Higher-only content", () => {
    const strands = ["Number", "Algebra", "Ratio, proportion and rates of change", "Geometry and measures", "Probability", "Statistics"];
    for (const c of [MATHS_KS3, MATHS_GCSE]) expect([...new Set(c.topics.map((t) => t.strand))]).toEqual(strands);
    expect(MATHS_KS3.topics.some((t) => t.objectives.some((o) => o.higherOnly))).toBe(false);
    expect(MATHS_GCSE.topics.filter(higherOnly).map((t) => t.id)).toEqual(["equation-of-circle", "iteration", "sine-cosine-rule"]);
  });
});

describe("matching a subject", () => {
  it("by stage and a maths-like name", () => {
    expect(catalogueFor({ name: "Maths", cycle: "GCSE" })?.id).toBe("maths-gcse");
    expect(catalogueFor({ name: "GCSE Mathematics", cycle: "GCSE" })?.id).toBe("maths-gcse");
    expect(catalogueFor({ name: "maths", cycle: "Key Stage 3" })?.id).toBe("maths-ks3");
    expect(catalogueFor({ name: "Biology", cycle: "GCSE" })).toBeUndefined();
    expect(catalogueFor({ name: "Aftermath studies", cycle: "GCSE" })).toBeUndefined();
  });
});

describe("tiers", () => {
  it("Foundation leaves out Higher-only objectives and topics; Higher keeps everything", () => {
    const foundation = topicsForTier(MATHS_GCSE, "Foundation");
    expect(foundation.some((t) => t.objectives.some((o) => o.higherOnly))).toBe(false);
    expect(foundation.map((t) => t.id)).not.toContain("sine-cosine-rule");
    expect(foundation.find((t) => t.id === "quadratic-equations")!.objectives.map((o) => o.text)).toEqual([
      "Solve quadratic equations by factorising",
      "Find approximate solutions from a graph",
    ]);
    expect(topicsForTier(MATHS_GCSE, "Higher")).toBe(MATHS_GCSE.topics);
    expect(topicsForTier(MATHS_KS3, "Foundation")).toBe(MATHS_KS3.topics); // KS3 isn't tiered
  });
});

async function subjectFor(cycle: "GCSE" | "Key Stage 3", level: "Foundation" | "Higher" | "Not tiered", name = "Maths") {
  const db = testDb();
  const [, luca] = await createInitialAccounts(db, {
    parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
    students: [{ displayName: "Luca", schoolYear: "Year 10", secretKind: "pin", secret: "1234" }],
  });
  return { db, subject: createSubject(db, luca.id, { name, cycle, level, notes: null }) };
}

describe("adding catalogue topics", () => {
  it("adds the ticked topics as drafts, in catalogue order, with the tier's objectives and their source", async () => {
    const { db, subject } = await subjectFor("GCSE", "Foundation");
    expect(addCatalogueTopics(db, subject, ["quadratic-equations", "calculating", "sine-cosine-rule", "no-such-topic"])).toBe(2);
    const list = listWorkingTopics(db, subject.id);
    expect(list.map((t) => [t.title, t.status, t.catalogueRef])).toEqual([
      ["Calculating with numbers", "draft", "maths-gcse/calculating"],
      ["Quadratic equations", "draft", "maths-gcse/quadratic-equations"],
    ]);
    expect(list[1].objectives).toEqual(["Solve quadratic equations by factorising", "Find approximate solutions from a graph"]);
    expect(list[1].sourceText).toBe("");
  });

  it("skips topics already added, drafts or published", async () => {
    const { db, subject } = await subjectFor("Key Stage 3", "Not tiered");
    addCatalogueTopics(db, subject, ["ratio"]);
    publishTopics(db, subject.id);
    expect(addCatalogueTopics(db, subject, ["ratio", "sequences"])).toBe(1);
    expect(listWorkingTopics(db, subject.id).map((t) => t.title)).toEqual(["Ratio", "Sequences"]);
    expect(importedRefs(db, subject.id)).toEqual(new Set(["maths-ks3/ratio", "maths-ks3/sequences"]));
  });

  it("an archived topic can be added again", async () => {
    const { db, subject } = await subjectFor("Key Stage 3", "Not tiered");
    addCatalogueTopics(db, subject, ["ratio"]);
    const [ratio] = listWorkingTopics(db, subject.id);
    db.update(topics).set({ status: "archived" }).where(eq(topics.id, ratio.id)).run();
    expect(importedRefs(db, subject.id).size).toBe(0);
    expect(addCatalogueTopics(db, subject, ["ratio"])).toBe(1);
    expect(listWorkingTopics(db, subject.id).map((t) => [t.title, t.status])).toEqual([["Ratio", "draft"]]);
  });

  it("adds none of them when one insert fails", async () => {
    const { db, subject } = await subjectFor("Key Stage 3", "Not tiered");
    db.run(sql`CREATE TRIGGER fail_sequences BEFORE INSERT ON topics WHEN NEW.catalogue_ref = 'maths-ks3/sequences' BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    expect(() => addCatalogueTopics(db, subject, ["ratio", "sequences"])).toThrow(/boom/);
    expect(listWorkingTopics(db, subject.id)).toEqual([]);
  });

  it("Higher tier gets the Higher-only objectives; subjects without a catalogue get nothing", async () => {
    const { db, subject } = await subjectFor("GCSE", "Higher");
    addCatalogueTopics(db, subject, ["quadratic-equations"]);
    expect(listWorkingTopics(db, subject.id)[0].objectives).toContain("Solve quadratics with the quadratic formula");
    const bio = await subjectFor("GCSE", "Higher", "Biology");
    expect(addCatalogueTopics(bio.db, bio.subject, ["quadratic-equations"])).toBe(0);
  });
});
