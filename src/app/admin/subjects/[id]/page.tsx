import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { getSubject } from "@/lib/subjects";
import { EditSubjectForm } from "./EditSubjectForm";

export default function EditSubjectPage(props: PageProps<"/admin/subjects/[id]">) {
  return (
    <PageFrame title="Edit subject">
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

  return (
    <div className="space-y-4">
      <p className="opacity-75">
        For <strong>{student?.displayName}</strong>
        {subject.archivedAt && " · archived"}
      </p>
      <EditSubjectForm subject={subject} />
      <Link href="/admin" className="inline-block underline">
        Back to the parent area
      </Link>
    </div>
  );
}
