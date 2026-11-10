import { Suspense } from "react";
import { LogoutButton } from "@/components/LogoutButton";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";

/** Parent home. Subjects, uploads and the dashboard arrive in later stories. */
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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p>
          Signed in as <strong>{user.displayName}</strong>
        </p>
        <LogoutButton />
      </div>
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Students</h2>
        <ul className="list-disc pl-5">
          {students.map((s) => (
            <li key={s.id}>{s.displayName}</li>
          ))}
        </ul>
        <p className="text-sm opacity-60">Subjects and uploads come next (stories S03–S06).</p>
      </section>
    </div>
  );
}
