import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { listDocuments } from "@/lib/documents";
import { getSubject } from "@/lib/subjects";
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

      <section aria-labelledby="details" className="space-y-4">
        <h2 id="details" className="text-xl font-semibold">
          Subject details
        </h2>
        <EditSubjectForm subject={subject} />
      </section>
    </div>
  );
}
