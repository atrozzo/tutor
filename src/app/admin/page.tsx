import { Suspense } from "react";
import Link from "next/link";
import { LogoutButton } from "@/components/LogoutButton";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import type { Subject } from "@/db/schema";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { documentCounts } from "@/lib/documents";
import { listSubjectsForParent } from "@/lib/subjects";
import { BackupPanel } from "@/components/backups";
import { BudgetBanner } from "@/components/budget";
import { backupHealth } from "@/lib/backup";
import { dataPaths, loadEnv } from "@/lib/env";
import { errorsInLastDay } from "@/lib/log";
import { WellbeingAlerts } from "@/components/flags";
import { budgetStatus } from "@/lib/ai/budget";
import { unacknowledgedWellbeing } from "@/lib/flags";
import { AddSubjectForm } from "./AddSubjectForm";
import { ArchiveButton } from "./ArchiveButton";

/** Parent home: each student's subjects, with a link to their progress dashboard (S23). */
export default function AdminPage() {
  return (
    <PageFrame title="Parent area">
      <Suspense fallback={<Loading />}>
        <AdminHome />
      </Suspense>
    </PageFrame>
  );
}

async function AdminHome() {
  const user = await requireUser("parent");
  const students = listLoginProfiles(db()).filter((p) => p.role === "student");
  const fileCounts = documentCounts(db());
  const env = loadEnv();
  const errorsToday = errorsInLastDay(db());

  return (
    <div className="space-y-8">
      <div className="flex items-center justify-between gap-4">
        <p>
          Signed in as <strong>{user.displayName}</strong>
        </p>
        <LogoutButton />
      </div>

      <BudgetBanner status={budgetStatus(db())} />
      <WellbeingAlerts flags={unacknowledgedWellbeing(db())} />
      <nav aria-label="Parent tools" className="flex flex-wrap gap-x-6 gap-y-2">
        <Link href="/admin/flags" className="underline">
          Flagged messages →
        </Link>
        <Link href="/admin/usage" className="underline">
          AI usage and cap →
        </Link>
        <Link href="/admin/errors" className="underline">
          Recent errors{errorsToday > 0 ? ` (${errorsToday} in the last day)` : ""} →
        </Link>
      </nav>

      <BackupPanel health={backupHealth(db(), dataPaths(env).backupDir)} keep={env.BACKUP_KEEP} hour={env.BACKUP_HOUR} />

      {students.map((student) => {
        const all = listSubjectsForParent(db(), student.id);
        const active = all.filter((s) => !s.archivedAt);
        const archived = all.filter((s) => s.archivedAt);
        return (
          <section key={student.id} aria-labelledby={`student-${student.id}`} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`student-${student.id}`} className="text-xl font-semibold">
                {student.displayName}
              </h2>
              <Link href={`/admin/progress/${student.id}`} className="text-sm underline" aria-label={`${student.displayName}'s progress`}>
                Progress →
              </Link>
            </div>

            {active.length === 0 ? (
              <p className="opacity-70">No subjects yet.</p>
            ) : (
              <ul className="space-y-2" aria-label={`${student.displayName}'s subjects`}>
                {active.map((s) => (
                  <SubjectRow key={s.id} subject={s} files={fileCounts.get(s.id) ?? 0} />
                ))}
              </ul>
            )}

            <AddSubjectForm studentId={student.id} studentName={student.displayName} />

            {archived.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer opacity-75">Archived ({archived.length})</summary>
                <ul className="mt-2 space-y-2" aria-label={`${student.displayName}'s archived subjects`}>
                  {archived.map((s) => (
                    <SubjectRow key={s.id} subject={s} files={fileCounts.get(s.id) ?? 0} />
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

function SubjectRow({ subject: s, files }: { subject: Subject; files: number }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-black/15 dark:border-white/20 px-4 py-3">
      <div className="min-w-0">
        <p className="font-medium">{s.name}</p>
        <p className="text-sm opacity-70">
          {s.cycle} · {s.level} · {files === 0 ? "no files yet" : files === 1 ? "1 file" : `${files} files`}
        </p>
        {s.notes && <p className="mt-1 text-sm opacity-70 line-clamp-2">{s.notes}</p>}
      </div>
      <div className="flex gap-2">
        <Link
          href={`/admin/subjects/${s.id}`}
          aria-label={`Edit ${s.name}`}
          className="rounded-md border border-black/20 dark:border-white/25 px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10"
        >
          Edit
        </Link>
        <ArchiveButton id={s.id} archived={!!s.archivedAt} label={s.name} />
      </div>
    </li>
  );
}
