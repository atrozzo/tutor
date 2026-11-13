import type { SubjectCycle } from "@/db/enums";

/**
 * A curriculum catalogue (structured topics with learning objectives) written
 * from an official, openly licensed source. Parents add topics from it to a
 * subject instead of, or as well as, generating them from uploaded material.
 */

export type CatalogueObjective = {
  text: string;
  /** GCSE content only Higher tier students are assessed on (bold in the DfE subject content). */
  higherOnly?: boolean;
};

export type CatalogueTopic = {
  /** Stable within its catalogue; stored on imported topics as "<catalogue id>/<topic id>". */
  id: string;
  /** Section of the curriculum, e.g. "Number", "Algebra". */
  strand: string;
  title: string;
  objectives: CatalogueObjective[];
};

export type Catalogue = {
  id: string;
  subject: string;
  /** Subject names this catalogue fits (lowercase, matched as whole words). */
  matches: string[];
  stage: SubjectCycle;
  title: string;
  source: { title: string; publisher: string; url: string };
  licence: { name: string; url: string };
  /** Whether objectives can be Higher tier only (GCSE). */
  tiered: boolean;
  topics: CatalogueTopic[];
};
