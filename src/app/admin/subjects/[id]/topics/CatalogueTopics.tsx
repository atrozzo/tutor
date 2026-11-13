import { addCatalogueTopicsAction } from "@/app/actions/topics";
import { buttonClass } from "@/components/ui";
import type { Subject } from "@/db/schema";
import { catalogueRef, higherOnly, topicsForTier, type Catalogue } from "@/lib/curriculum";

/**
 * Add topics from the national curriculum catalogue: tick topics (grouped by strand)
 * and add them as drafts. Works without JavaScript (a plain form).
 */
export function CatalogueTopics({
  catalogue,
  subject,
  imported,
  open,
}: {
  catalogue: Catalogue;
  subject: Pick<Subject, "id" | "level">;
  imported: Set<string>;
  open: boolean;
}) {
  const list = topicsForTier(catalogue, subject.level);
  const strands = [...new Set(list.map((t) => t.strand))];
  const remaining = list.filter((t) => !imported.has(catalogueRef(catalogue, t))).length;
  const foundation = catalogue.tiered && subject.level === "Foundation";

  return (
    <section aria-label="National curriculum" className="rounded-xl border border-black/15 dark:border-white/20">
      <details open={open}>
        <summary className="cursor-pointer px-4 py-3 font-medium">
          Add topics from the national curriculum ({catalogue.title}) · {remaining} of {list.length} not added yet
        </summary>
        <form action={addCatalogueTopicsAction} className="space-y-4 px-4 pb-4">
          <input type="hidden" name="subjectId" value={subject.id} />
          <p className="text-sm opacity-80">
            Tick the topics to add. They are added as drafts with their learning objectives, so you can edit, reorder and publish them as
            usual.
            {catalogue.tiered &&
              (foundation
                ? " Foundation tier: Higher-only content is left out."
                : " Higher tier: includes the Higher-only content, marked H.")}{" "}
            Topics without uploaded material are taught from their objectives; upload the school&apos;s worksheets or notes to match how
            your child is taught.
          </p>
          {strands.map((strand) => (
            <fieldset key={strand} className="space-y-1.5">
              <legend className="font-semibold">{strand}</legend>
              {list
                .filter((t) => t.strand === strand)
                .map((t) => {
                  const added = imported.has(catalogueRef(catalogue, t));
                  const label = `${t.title}${catalogue.tiered && !foundation && higherOnly(t) ? " (Higher only)" : ""}`;
                  return (
                    <div key={t.id} className={added ? "opacity-60" : ""}>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" name="topic" value={t.id} disabled={added} defaultChecked={added} className="mt-1.5" />
                        <span>
                          {label}
                          {added && <span className="text-sm"> · added</span>}
                        </span>
                      </label>
                      {/* Outside the label, so opening the list doesn't tick the box. */}
                      <details className="ml-6 text-sm">
                        <summary className="cursor-pointer opacity-70">
                          {t.objectives.length} objectives<span className="sr-only"> for {t.title}</span>
                        </summary>
                        <ul className="list-disc pl-5">
                          {t.objectives.map((obj, i) => (
                            <li key={i}>
                              {obj.text}
                              {obj.higherOnly && !foundation && (
                                <>
                                  <span aria-hidden className="ml-1 rounded bg-black/10 dark:bg-white/15 px-1 text-xs" title="Higher tier only">
                                    H
                                  </span>
                                  <span className="sr-only"> (Higher tier only)</span>
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                      </details>
                    </div>
                  );
                })}
            </fieldset>
          ))}
          <button type="submit" className={buttonClass} disabled={remaining === 0}>
            Add ticked topics as drafts
          </button>
          <p className="text-xs opacity-70">
            Written from{" "}
            <a href={catalogue.source.url} className="underline" target="_blank" rel="noreferrer">
              {catalogue.source.title}
            </a>{" "}
            ({catalogue.source.publisher}), Crown copyright, used under the{" "}
            <a href={catalogue.licence.url} className="underline" target="_blank" rel="noreferrer">
              {catalogue.licence.name}
            </a>
            .
          </p>
        </form>
      </details>
    </section>
  );
}
