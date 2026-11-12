import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { AcknowledgeButton, VerdictBadge, WellbeingAlerts } from "@/components/flags";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import { FLAGGED_VERDICTS, flagCounts, listFlaggedMessages, unacknowledgedWellbeing, VERDICT_LABEL, type FlaggedVerdict } from "@/lib/flags";
import { formatDate, formatDateTime } from "@/lib/format";

/** Off-topic, unsafe and well-being messages per child (S25), with filters by child and type. */
export default function FlagsPage(props: PageProps<"/admin/flags">) {
  return (
    <PageFrame title="Flagged messages" wide>
      <Suspense fallback={<Loading />}>
        <FlagLog searchParams={props.searchParams} />
      </Suspense>
    </PageFrame>
  );
}

function one(v: string | string[] | undefined) {
  return Array.isArray(v) ? v[0] : v;
}

async function FlagLog({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireUser("parent");
  await connection();
  const search = await searchParams;
  const students = listLoginProfiles(db()).filter((p) => p.role === "student");
  const child = students.find((s) => String(s.id) === one(search.child));
  const typeParam = one(search.type);
  const type = FLAGGED_VERDICTS.includes(typeParam as FlaggedVerdict) ? (typeParam as FlaggedVerdict) : undefined;

  const flags = listFlaggedMessages(db(), { studentId: child?.id, verdicts: type ? [type] : undefined });
  const counts = flagCounts(db(), child?.id);
  const href = (c: number | undefined, t: FlaggedVerdict | undefined) => {
    const p = new URLSearchParams();
    if (c) p.set("child", String(c));
    if (t) p.set("type", t);
    const q = p.toString();
    return `/admin/flags${q ? `?${q}` : ""}`;
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${active ? "border-blue-600 bg-blue-600 text-white" : "border-black/20 dark:border-white/25 hover:bg-black/5 dark:hover:bg-white/10"}`;

  return (
    <div className="space-y-5">
      <Link href="/admin" className="inline-block underline">
        ← Parent area
      </Link>

      <WellbeingAlerts flags={unacknowledgedWellbeing(db())} />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2" role="group" aria-label="Filters">
        <nav aria-label="Child" className="flex flex-wrap gap-2">
          <Link href={href(undefined, type)} aria-current={!child ? "page" : undefined} className={chip(!child)}>
            All children
          </Link>
          {students.map((s) => (
            <Link key={s.id} href={href(s.id, type)} aria-current={child?.id === s.id ? "page" : undefined} className={chip(child?.id === s.id)}>
              {s.displayName}
            </Link>
          ))}
        </nav>
        <nav aria-label="Type" className="flex flex-wrap gap-2">
          <Link href={href(child?.id, undefined)} aria-current={!type ? "page" : undefined} className={chip(!type)}>
            All types
          </Link>
          {FLAGGED_VERDICTS.map((v) => (
            <Link key={v} href={href(child?.id, v)} aria-current={type === v ? "page" : undefined} className={chip(type === v)}>
              {VERDICT_LABEL[v]} ({counts[v]})
            </Link>
          ))}
        </nav>
      </div>

      {flags.length === 0 ? (
        <p className="opacity-70">No flagged messages{child ? ` for ${child.displayName}` : ""}{type ? ` of this type` : ""}.</p>
      ) : (
        <ol className="space-y-2" aria-label="Flagged messages">
          {flags.map((f) => (
            <li
              key={f.id}
              className={`space-y-1 rounded-xl border px-4 py-3 ${
                f.verdict === "wellbeing" && !f.acknowledgedAt ? "border-2 border-rose-600" : "border-black/15 dark:border-white/20"
              }`}
            >
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <VerdictBadge verdict={f.verdict} />
                <strong>{f.studentName}</strong>
                <span className="opacity-70">
                  {formatDateTime(f.createdAt)} · {f.subjectName}: {f.topicTitle}
                </span>
              </p>
              <blockquote className="whitespace-pre-wrap break-words">“{f.content}”</blockquote>
              {f.reason && <p className="text-sm opacity-70">Why it was flagged: {f.reason}</p>}
              <div className="text-sm">
                {f.acknowledgedAt ? (
                  <span className="opacity-70">Seen {formatDate(f.acknowledgedAt)}</span>
                ) : (
                  <AcknowledgeButton messageId={f.id} />
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
