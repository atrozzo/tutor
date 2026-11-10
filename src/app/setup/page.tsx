import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { hasAccounts } from "@/lib/auth/accounts";
import { SCHOOL_YEARS } from "@/lib/auth/validation";
import { SetupForm } from "./SetupForm";

export default function SetupPage() {
  return (
    <PageFrame
      title="Welcome to AI Tutor"
      subtitle="Create the accounts: one for you (the parent) and one for each student."
    >
      <Suspense fallback={<Loading />}>
        <SetupGate />
      </Suspense>
    </PageFrame>
  );
}

/** Setup only runs once: when accounts exist, go to the login page. */
async function SetupGate() {
  await connection();
  if (hasAccounts(db())) redirect("/login");
  return <SetupForm schoolYears={[...SCHOOL_YEARS]} />;
}
