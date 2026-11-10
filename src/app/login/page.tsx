import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { HOME_FOR_ROLE } from "@/lib/auth/access";
import { hasAccounts, listLoginProfiles } from "@/lib/auth/accounts";
import { getSessionUser } from "@/lib/auth/dal";
import { LoginForm } from "./LoginForm";

export default function LoginPage() {
  return (
    <PageFrame title="Who's studying?" subtitle="Choose your name to sign in.">
      <Suspense fallback={<Loading />}>
        <LoginGate />
      </Suspense>
    </PageFrame>
  );
}

async function LoginGate() {
  const user = await getSessionUser(); // reads the cookie, so this runs per request
  if (!hasAccounts(db())) redirect("/setup");
  if (user) redirect(HOME_FOR_ROLE[user.role]);
  return <LoginForm profiles={listLoginProfiles(db())} />;
}
