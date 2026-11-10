import { Suspense } from "react";
import { LogoutButton } from "@/components/LogoutButton";
import { Loading, PageFrame } from "@/components/ui";
import { requireUser } from "@/lib/auth/dal";

/** Student home. The learning path arrives in story S07. */
export default function LearnPage() {
  return (
    <PageFrame title="My study">
      <Suspense fallback={<Loading />}>
        <StudentHome />
      </Suspense>
    </PageFrame>
  );
}

async function StudentHome() {
  const user = await requireUser("student");
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-xl">
          Hi <strong>{user.displayName}</strong>
          {user.schoolYear && <span className="opacity-60"> · {user.schoolYear}</span>}
        </p>
        <LogoutButton />
      </div>
      <p className="opacity-75">Your subjects will appear here once your parent adds them.</p>
    </div>
  );
}
