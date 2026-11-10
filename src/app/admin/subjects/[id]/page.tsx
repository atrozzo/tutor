import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { listDocuments } from "@/lib/documents";
import { getSubject } from "@/lib/subjects";
import { listWorkingTopics } from "@/lib/topics/service";
import { DocumentList } from "./DocumentList";
import { EditSubjectForm } from "./EditSubjectForm";
import { UploadDocuments } from "./UploadDocuments";

export default function EditSubjectPage(props: PageProps<"/admin/subjects/[id]">) {
  return (
    <PageFrame title="Subject">
      <Suspense fallback={<Loading />}>
        <EditSubject params={props.params} />
      </Suspense>
    </PageFrame>
  );
}

async function EditSubject({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("parent");
  const id = Number((await params).id);
  const subject = Number.isInteger(id) ? getSubject(db(), id) : undefined;
  if (!subject) notFound();
  const student = listLoginProfiles(db()).find((p) => p.id === subject.studentId);
  const documents = listDocuments(db(), subject.id);
  const working = listWorkingTopics(db(), subject.id);
  const topicCount = working.length;
  const draftCount = working.filter((t) => t.status === "draft").length;

  return (
    <div className="space-y-10">
      <Link href="/admin" className="inline-block underline">
        ← Back to the parent area
      </Link>

      <section aria-labelledby="material" className="space-y-4">
        <div>
          <h2 id="material" className="text-xl font-semibold">
            {subject.name}: program material
          </h2>
          <p className="opacity-75">
            For <strong>{student?.displayName}</strong>
            {subject.archivedAt && " · archived"}. The tutor will teach from these files.
          </p>
        </div>
        <DocumentList documents={documents} />
        <UploadDocuments subjectId={subject.id} />
      </section>

      <section aria-labelledby="topics" className="space-y-3">
        <h2 id="topics" className="text-xl font-semibold">
          Topics
        </h2>
        <p className="opacity-75">
          {topicCount === 0
            ? "No topics yet. The AI can plan them from the material above."
            : `${topicCount} topic${topicCount === 1 ? "" : "s"} (${draftCount} draft).`}
        </p>
        <Link href={`/admin/subjects/${subject.id}/topics`} className="inline-block underline">
          Manage topics →
        </Link>
      </section>

      <section aria-labelledby="details" className="space-y-4">
        <h2 id="details" className="text-xl font-semibold">
          Subject details
        </h2>
        <EditSubjectForm subject={subject} />
      </section>
    </div>
  );
}
