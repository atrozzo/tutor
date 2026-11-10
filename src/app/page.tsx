import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { accessRedirect, HOME_FOR_ROLE } from "@/lib/auth/access";
import { hasAccounts } from "@/lib/auth/accounts";
import { getSessionUser } from "@/lib/auth/dal";

/** Entry point: send everyone to the right place (setup, login, or their home). */
export default function Home() {
  return (
    <PageFrame title="AI Tutor">
      <Suspense fallback={<Loading />}>
        <RouteByUser />
      </Suspense>
    </PageFrame>
  );
}

async function RouteByUser() {
  const user = await getSessionUser();
  const target = accessRedirect({ hasAccounts: hasAccounts(db()), user }) ?? HOME_FOR_ROLE[user!.role];
  redirect(target);
  return null;
}
