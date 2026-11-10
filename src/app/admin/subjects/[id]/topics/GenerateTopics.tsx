"use client";

import { useState } from "react";
import { generateTopicsAction } from "@/app/actions/topics";
import { buttonClass } from "@/components/ui";
import { useHydrated } from "@/components/useHydrated";

/**
 * "Generate topics" button. When topics already exist it asks for confirmation
 * first, and explains what regenerating does.
 */
export function GenerateTopics({
  subjectId,
  hasTopics,
  publishedCount,
  running,
  studentName,
}: {
  subjectId: number;
  hasTopics: boolean;
  publishedCount: number;
  running: boolean;
  studentName: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const hydrated = useHydrated();

  if (running) {
    return (
      <p role="status" className="rounded-lg bg-blue-500/10 px-4 py-3">
        Reading the material and planning topics… This can take a minute or two. The page updates by itself.
      </p>
    );
  }

  if (hasTopics && !confirming) {
    return (
      <button type="button" className={buttonClass} disabled={!hydrated} onClick={() => setConfirming(true)}>
        Regenerate topics
      </button>
    );
  }

  return (
    <form action={generateTopicsAction} className="space-y-3">
      <input type="hidden" name="subjectId" value={subjectId} />
      {confirming && (
        <div role="alertdialog" aria-label="Confirm regenerate" className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-4">
          <p className="font-medium">Replace the topics with a new AI breakdown?</p>
          <ul className="list-disc pl-5 text-sm">
            <li>Draft topics and your edits to them are replaced.</li>
            {publishedCount > 0 && (
              <li>
                The {publishedCount} published topic{publishedCount === 1 ? "" : "s"} are archived:{" "}
                {studentName}&apos;s progress on them is kept, but they&apos;re hidden until you publish the new topics.
              </li>
            )}
          </ul>
        </div>
      )}
      <div className="flex gap-3">
        <button type="submit" className={buttonClass} disabled={!hydrated}>
          {confirming ? "Yes, regenerate" : "Generate topics"}
        </button>
        {confirming && (
          <button type="button" className="rounded-lg border px-5 py-3" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
