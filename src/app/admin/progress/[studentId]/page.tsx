import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { StatusBadge } from "@/components/progress";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { listLoginProfiles } from "@/lib/auth/accounts";
import { requireUser } from "@/lib/auth/dal";
import {
  formatMinutes,
  NEEDS_HELP_ATTEMPTS,
  resolveWeek,
  studentDashboard,
  studentStudyTime,
  weakAreas,
  weekOf,
  weeklySummary,
  type DashboardSubject,
  type StudyWeek,
  type WeakArea,
  type WeeklySummary,
} from "@/lib/dashboard";
import { WellbeingAlerts } from "@/components/flags";
import { loadEnv } from "@/lib/env";
import { unacknowledgedWellbeing } from "@/lib/flags";
import { formatDate } from "@/lib/format";

/** The parent's progress dashboard for one child (S23): everything on one screen. */
export default function ProgressPage(
  props: PageProps<"/admin/progress/[studentId]">,
) {
  return (
    <PageFrame title="Progress" wide>
      <Suspense fallback={<Loading />}>
        <Dashboard params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </PageFrame>
  );
}

async function Dashboard({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser("parent");
  await connection();
  const students = listLoginProfiles(db()).filter((p) => p.role === "student");
  const id = Number((await params).studentId);
  const student = students.find((s) => s.id === id);
  if (!student) notFound();

  const passMark = loadEnv().PASS_MARK;
  const weekParam = (await searchParams).week;
  const week = resolveWeek(Array.isArray(weekParam) ? weekParam[0] : weekParam, new Date());
  const subjects = studentDashboard(db(), student.id, passMark);
  const weeks = studentStudyTime(db(), student.id);
  const help = subjects.flatMap((s) =>
    s.topics
      .filter((t) => t.needsHelp)
      .map((t) => ({ subject: s.name, topic: t })),
  );
  const thisWeek = weeks[weeks.length - 1];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/admin" className="underline">
          ← Parent area
        </Link>
        <nav aria-label="Children" className="flex gap-2">
          {students.map((s) => (
            <Link
              key={s.id}
              href={`/admin/progress/${s.id}`}
              aria-current={s.id === student.id ? "page" : undefined}
              className={`rounded-full border px-3 py-1 text-sm ${
                s.id === student.id
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-black/20 dark:border-white/25 hover:bg-black/5 dark:hover:bg-white/10"
              }`}
            >
              {s.displayName}
            </Link>
          ))}
        </nav>
      </div>

      <WellbeingAlerts flags={unacknowledgedWellbeing(db(), student.id)} logHref={`/admin/flags?child=${student.id}`} />

      <h2 className="text-2xl font-semibold">{student.displayName}</h2>

      <div className="grid gap-4 sm:grid-cols-[1fr_1.4fr]">
        <section
          aria-label="Summary"
          className="space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3"
        >
          <p>
            <span className="text-3xl font-semibold">
              {formatMinutes(thisWeek.minutes)}
            </span>
            <span className="block text-sm opacity-70">studied this week</span>
          </p>
          <p>
            <span className="text-xl font-semibold">
              {subjects.reduce((n, s) => n + s.passed, 0)} of{" "}
              {subjects.reduce((n, s) => n + s.topics.length, 0)}
            </span>
            <span className="block text-sm opacity-70">
              topics passed (pass mark {passMark}%)
            </span>
          </p>
        </section>
        <StudyChart weeks={weeks} />
      </div>

      {help.length > 0 && (
        <section
          aria-label="Needs help"
          className="space-y-1 rounded-xl border-2 border-amber-600 bg-amber-500/10 px-4 py-3"
        >
          <p className="font-semibold">⚠ Needs help</p>
          <p className="text-sm opacity-80">
            Still below {passMark}% after {NEEDS_HELP_ATTEMPTS} or more quiz
            attempts:
          </p>
          <ul className="list-disc pl-5">
            {help.map(({ subject, topic }) => (
              <li key={topic.id}>
                {subject}: <strong>{topic.title}</strong> (best{" "}
                {topic.bestScore ?? 0}%, {topic.attempts} attempts)
              </li>
            ))}
          </ul>
        </section>
      )}

      <WeekSummary studentId={student.id} week={week} summary={weeklySummary(db(), student.id, week)} current={week === weekOf(new Date())} />
      <WeakAreas areas={weakAreas(db(), student.id)} />

      {subjects.length === 0 ? (
        <p className="opacity-70">No subjects yet.</p>
      ) : (
        <div className="space-y-2">
          {subjects.map((s) => (
            <SubjectTable key={s.id} subject={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function SubjectTable({ subject: s }: { subject: DashboardSubject }) {
  const helpCount = s.topics.filter((t) => t.needsHelp).length;
  const last = s.topics.reduce<Date | null>(
    (max, t) =>
      t.lastActivityAt && (!max || t.lastActivityAt > max)
        ? t.lastActivityAt
        : max,
    null,
  );
  return (
    <section aria-label={s.name}>
      <details className="rounded-xl border border-black/15 dark:border-white/20 px-4 py-2 open:pb-3">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 py-1">
          <span>
            <span className="font-semibold">{s.name}</span>
            <span className="ml-2 text-sm opacity-70">
              {s.cycle} · {s.level}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-3 text-sm">
            {helpCount > 0 && (
              <span className="whitespace-nowrap rounded-full bg-amber-600 px-2 py-0.5 text-xs font-medium text-white">
                ⚠ {helpCount} needs help
              </span>
            )}
            <span className="tabular-nums">
              {s.passed} of {s.topics.length} passed
            </span>
            <span className="opacity-70">
              {last ? `active ${formatDate(last)}` : "not started"}
            </span>
            <span aria-hidden="true" className="opacity-60">
              ▾
            </span>
          </span>
        </summary>
        {s.topics.length === 0 ? (
          <p className="text-sm opacity-70">No published topics yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{s.name} topics</caption>
              <thead>
                <tr className="border-b border-black/15 dark:border-white/20">
                  <th scope="col" className="py-1.5 pr-2 font-medium">
                    Topic
                  </th>
                  <th scope="col" className="py-1.5 pr-2 font-medium">
                    Status
                  </th>
                  <th
                    scope="col"
                    className="py-1.5 pr-2 text-right font-medium"
                  >
                    Best
                  </th>
                  <th
                    scope="col"
                    className="py-1.5 pr-2 text-right font-medium"
                  >
                    Latest
                  </th>
                  <th
                    scope="col"
                    className="py-1.5 pr-2 text-right font-medium"
                  >
                    Attempts
                  </th>
                  <th scope="col" className="py-1.5 font-medium">
                    Last activity
                  </th>
                </tr>
              </thead>
              <tbody>
                {s.topics.map((t) => (
                  <tr
                    key={t.id}
                    className={`border-b border-black/5 dark:border-white/10 ${t.needsHelp ? "bg-amber-500/15" : ""}`}
                    data-needs-help={t.needsHelp ? "true" : undefined}
                  >
                    <th scope="row" className="py-1.5 pr-2 font-normal">
                      {t.position}. {t.title}
                      {t.needsHelp && (
                        <span className="ml-2 whitespace-nowrap rounded-full bg-amber-600 px-2 py-0.5 text-xs font-medium text-white">
                          ⚠ Needs help
                        </span>
                      )}
                    </th>
                    <td className="py-1.5 pr-2">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {t.bestScore !== null ? `${t.bestScore}%` : "—"}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {t.latestScore !== null ? `${t.latestScore}%` : "—"}
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">
                      {t.latestQuizId ? (
                        <Link
                          href={`/admin/quizzes/${t.latestQuizId}`}
                          className="underline"
                          aria-label={`Review ${t.title} quiz (${t.attempts} attempts)`}
                        >
                          {t.attempts}
                        </Link>
                      ) : (
                        t.attempts
                      )}
                    </td>
                    <td className="py-1.5 whitespace-nowrap">
                      {t.lastActivityAt ? formatDate(t.lastActivityAt) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </section>
  );
}

/** Study time per week: one series, so one colour and no legend; the value shows on hover, and a table is there for screen readers. */
function StudyChart({ weeks }: { weeks: StudyWeek[] }) {
  const max = Math.max(60, ...weeks.map((w) => w.minutes));
  const label = (week: string) =>
    new Date(`${week}T12:00:00Z`).toLocaleDateString("en-IE", {
      day: "numeric",
      month: "short",
      timeZone: "UTC",
    });
  return (
    <section
      aria-labelledby="study-time"
      className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3"
    >
      <h3 id="study-time" className="text-sm font-medium">
        Study time per week (last {weeks.length} weeks)
      </h3>
      <div
        className="flex h-28 items-end gap-[2px] border-b border-black/20 dark:border-white/25"
        aria-hidden="true"
      >
        {weeks.map((w, i) => (
          <div
            key={w.week}
            className="group relative flex h-full flex-1 items-end justify-center"
          >
            <div
              className="w-full max-w-8 rounded-t-[4px] bg-blue-600 dark:bg-blue-400"
              style={{
                height: `${(w.minutes / max) * 100}%`,
                minHeight: w.minutes > 0 ? 2 : 0,
              }}
            />
            <span
              className={`pointer-events-none absolute -top-5 whitespace-nowrap text-xs tabular-nums ${
                i === weeks.length - 1 ? "" : "hidden group-hover:block"
              }`}
            >
              {formatMinutes(w.minutes)}
            </span>
          </div>
        ))}
      </div>
      <div className="flex gap-[2px] text-[10px] opacity-60" aria-hidden="true">
        {weeks.map((w) => (
          <span key={w.week} className="flex-1 text-center">
            {label(w.week)}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>Study time per week</caption>
        <thead>
          <tr>
            <th scope="col">Week starting</th>
            <th scope="col">Study time</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.week}>
              <td>{label(w.week)}</td>
              <td>{formatMinutes(w.minutes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const weekLabel = (week: string) =>
  new Date(`${week}T12:00:00Z`).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shiftWeek = (week: string, days: number) => new Date(Date.parse(`${week}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The child's week (S33): time studied against the week before, topics passed, quizzes and average score. */
function WeekSummary({ studentId, week, summary: w, current }: { studentId: number; week: string; summary: WeeklySummary; current: boolean }) {
  const diff = w.minutes - w.previousMinutes;
  const base = `/admin/progress/${studentId}`;
  return (
    <section aria-labelledby="week-heading" className="space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="week-heading" className="font-semibold">
          {current ? "This week" : "Week"} (from Monday {weekLabel(week)})
        </h3>
        <nav aria-label="Weeks" className="flex gap-3 text-sm">
          <Link href={`${base}?week=${shiftWeek(week, -7)}`} className="underline">
            ‹ Previous week
          </Link>
          {!current && (
            <Link href={`${base}?week=${shiftWeek(week, 7)}`} className="underline">
              Next week ›
            </Link>
          )}
        </nav>
      </div>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-sm opacity-70">Time studied</dt>
          <dd className="text-xl font-semibold">{formatMinutes(w.minutes)}</dd>
          <dd className="text-sm opacity-70">
            {diff === 0 ? "same as the week before" : `${diff > 0 ? "▲" : "▼"} ${formatMinutes(Math.abs(diff))} ${diff > 0 ? "more" : "less"} than the week before`}
          </dd>
        </div>
        <div>
          <dt className="text-sm opacity-70">Topics passed</dt>
          <dd className="text-xl font-semibold">{w.topicsPassed.length}</dd>
          {w.topicsPassed.length > 0 && (
            <dd className="text-sm opacity-70">{w.topicsPassed.map((t) => `${t.subjectName}: ${t.title}`).join(", ")}</dd>
          )}
        </div>
        <div>
          <dt className="text-sm opacity-70">Average quiz score</dt>
          <dd className="text-xl font-semibold">{w.averageScore !== null ? `${w.averageScore}%` : "—"}</dd>
          <dd className="text-sm opacity-70">
            {w.quizzesMarked} {w.quizzesMarked === 1 ? "quiz" : "quizzes"} marked
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** The learning objectives with the lowest scores in each topic's latest quiz (S33). */
function WeakAreas({ areas }: { areas: WeakArea[] }) {
  return (
    <section aria-labelledby="weak-heading" className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
      <h3 id="weak-heading" className="font-semibold">
        Weak areas
      </h3>
      {areas.length === 0 ? (
        <p className="text-sm opacity-70">Nothing to flag: no marked quiz has lost marks on an objective.</p>
      ) : (
        <>
          <p className="text-sm opacity-70">Lowest-scoring learning objectives in each topic&apos;s latest quiz: good things to encourage.</p>
          <ol className="space-y-1">
            {areas.map((a) => (
              <li key={`${a.topicId}-${a.objective}`} className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                <span>
                  <strong>{a.objective}</strong>{" "}
                  <span className="opacity-70">
                    ({a.subjectName}: {a.topicTitle})
                  </span>
                </span>
                <Link href={`/admin/quizzes/${a.quizId}`} className="whitespace-nowrap tabular-nums underline">
                  <span className="sr-only">Review the {a.topicTitle} quiz, {a.objective}: </span>
                  {a.percent}% ({a.marks}/{a.maxMarks})<span className="sr-only"> marks</span>
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
