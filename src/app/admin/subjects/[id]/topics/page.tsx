import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { publishTopicsAction, topicCommandAction } from "@/app/actions/topics";
import { RefreshWhilePending } from "@/components/RefreshWhilePending";
import { buttonClass, Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import type { Topic } from "@/db/schema";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { listDocuments } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { getSubject } from "@/lib/subjects";
import { listWorkingTopics, readableMaterial } from "@/lib/topics/service";
import { GenerateTopics } from "./GenerateTopics";
import { AddTopicForm, EditTopicForm } from "./TopicForms";
import { CatalogueTopics } from "./CatalogueTopics";
import { catalogueFor, catalogueOfRef, importedRefs } from "@/lib/curriculum";

export default function TopicsPage(props: PageProps<"/admin/subjects/[id]/topics">) {
  return (
    <PageFrame title="Topics">
      <Suspense fallback={<Loading />}>
        <Topics params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function Topics({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("parent");
  const id = Number((await params).id);
  const subject = Number.isInteger(id) ? getSubject(db(), id) : undefined;
  if (!subject) notFound();
  const student = listLoginProfiles(db()).find((p) => p.id === subject.studentId);
  const list = listWorkingTopics(db(), subject.id);
  const drafts = list.filter((t) => t.status === "draft").length;
  const published = list.length - drafts;
  const docNames = new Map(listDocuments(db(), subject.id).map((d) => [d.id, d.originalName]));
  const readableFiles = readableMaterial(db(), subject.id).length;
  const running = subject.topicGenStatus === "running";
  const catalogue = catalogueFor(subject);

  return (
    <div className="space-y-6">
      <RefreshWhilePending active={running} />
      <Link href={`/admin/subjects/${subject.id}`} className="inline-block underline">
        ← Back to {subject.name}
      </Link>

      <header className="space-y-1">
        <h2 className="text-xl font-semibold">
          {subject.name} for {student?.displayName}
        </h2>
        <p className="text-sm opacity-75">
          {published} published · {drafts} draft{drafts === 1 ? "" : "s"}
          {subject.topicsGeneratedAt && ` · last generated ${formatDate(subject.topicsGeneratedAt)}`}
        </p>
      </header>

      {catalogue && (
        <CatalogueTopics catalogue={catalogue} subject={subject} imported={importedRefs(db(), subject.id)} open={list.length === 0} />
      )}

      {readableFiles === 0 && !running ? (
        <p className="rounded-lg bg-amber-500/10 px-4 py-3">
          {catalogue
            ? "Or upload program material with readable text, and the AI plans the topics from it."
            : "Upload program material with readable text first. The AI plans the topics from it."}
        </p>
      ) : (
        <GenerateTopics
          subjectId={subject.id}
          hasTopics={list.length > 0}
          publishedCount={published}
          running={running}
          studentName={student?.displayName ?? "The student"}
        />
      )}

      {subject.topicGenStatus === "failed" && subject.topicGenError && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-4 py-3 text-red-800 dark:text-red-300">
          Couldn&apos;t generate topics: {subject.topicGenError}
        </p>
      )}

      {drafts > 0 && (
        <form action={publishTopicsAction} className="flex flex-wrap items-center gap-3 rounded-lg bg-green-500/10 px-4 py-3">
          <input type="hidden" name="subjectId" value={subject.id} />
          <p className="flex-1">
            {drafts} draft topic{drafts === 1 ? " is" : "s are"} not visible to {student?.displayName} yet.
          </p>
          <button type="submit" className={buttonClass}>
            Publish {drafts} topic{drafts === 1 ? "" : "s"}
          </button>
        </form>
      )}

      {list.length > 0 && (
        <ol className="space-y-3" aria-label="Topics">
          {list.map((t, i) => (
            <TopicCard key={t.id} topic={t} index={i} isLast={i === list.length - 1} docNames={docNames} />
          ))}
        </ol>
      )}

      <AddTopicForm subjectId={subject.id} />
    </div>
  );
}

const smallButton =
  "rounded-md border border-black/20 dark:border-white/25 px-2.5 py-1 text-sm hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40";

function Command({ id, command, label, children, disabled }: { id: number; command: string; label: string; children: React.ReactNode; disabled?: boolean }) {
  return (
    <form action={topicCommandAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="command" value={command} />
      <button type="submit" aria-label={label} className={smallButton} disabled={disabled}>
        {children}
      </button>
    </form>
  );
}

function TopicCard({ topic: t, index, isLast, docNames }: { topic: Topic; index: number; isLast: boolean; docNames: Map<number, string> }) {
  const sources = t.sourceRefs.map(
    (r) => `${docNames.get(r.documentId) ?? "deleted file"} (blocks ${r.fromBlock + 1}–${r.toBlock + 1})`,
  );
  return (
    <li className="space-y-2 rounded-lg border border-black/15 dark:border-white/20 px-4 py-3" aria-label={`Topic ${index + 1}: ${t.title}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-semibold">
          {index + 1}. {t.title}{" "}
          <span
            className={
              "ml-1 rounded px-1.5 py-0.5 text-xs font-medium " +
              (t.status === "draft" ? "bg-amber-500/20" : "bg-green-500/20")
            }
          >
            {t.status === "draft" ? "Draft" : "Published"}
          </span>
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Command id={t.id} command="up" label={`Move ${t.title} up`} disabled={index === 0}>↑</Command>
          <Command id={t.id} command="down" label={`Move ${t.title} down`} disabled={isLast}>↓</Command>
          <Command id={t.id} command="merge" label={`Merge ${t.title} with the next topic`} disabled={isLast}>
            Merge with next
          </Command>
          <Command id={t.id} command="delete" label={`Delete ${t.title}`}>Delete</Command>
        </div>
      </div>
      <ul className="list-disc pl-5 text-sm">
        {t.objectives.map((o, k) => (
          <li key={k}>{o}</li>
        ))}
      </ul>
      <p className="text-xs opacity-70">
        Source:{" "}
        {sources.length > 0
          ? sources.join("; ")
          : catalogueOfRef(t.catalogueRef)
            ? `${catalogueOfRef(t.catalogueRef)!.title} (no uploaded material)`
            : "added by you (no source material)"}
      </p>
      {t.sourceText && (
        <details className="text-sm">
          <summary className="cursor-pointer opacity-80">Show source material</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-black/10 dark:border-white/15 p-3 font-mono text-xs">
            {t.sourceText}
          </pre>
        </details>
      )}
      <details>
        <summary className="cursor-pointer text-sm opacity-80">Edit</summary>
        <EditTopicForm topic={t} />
      </details>
    </li>
  );
}
