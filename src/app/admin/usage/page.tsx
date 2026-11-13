import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { BudgetBanner, euro } from "@/components/budget";
import { Loading, PageFrame } from "@/components/ui";
import { db } from "@/db";
import { budgetStatus, monthBreakdown, WARN_AT, type SpendRow } from "@/lib/ai/budget";
import { priceTable } from "@/lib/ai/pricing";
import { requireUser } from "@/lib/auth/dal";
import { loadEnv } from "@/lib/env";
import { CapForm } from "./CapForm";
import { ProviderForm } from "./ProviderForm";
import { activeProvider, PROVIDER_LABEL, providerConfigured } from "@/lib/ai/chatAi";

const FEATURE_LABEL: Record<string, string> = {
  tutor: "Tutor replies",
  guard: "On-topic check",
  summary: "Session notes",
  topics: "Topic planning",
  quiz: "Quiz writing",
  grading: "Quiz marking",
  ocr: "Reading scans and photos",
  answer_photo: "Reading photo answers",
};

/** AI spend this month per child and feature, and the monthly cap (S27). */
export default function UsagePage() {
  return (
    <PageFrame title="AI usage" wide>
      <Suspense fallback={<Loading />}>
        <Usage />
      </Suspense>
    </PageFrame>
  );
}

async function Usage() {
  await requireUser("parent");
  await connection();
  const status = budgetStatus(db());
  const { byChild, byFeature, byModel } = monthBreakdown(db());
  const env = loadEnv();
  const month = new Date().toLocaleDateString("en-IE", { month: "long", year: "numeric", timeZone: "Europe/Dublin" });
  const pct = Math.min(100, Math.round(status.fraction * 100));

  return (
    <div className="space-y-6">
      <Link href="/admin" className="inline-block underline">
        ← Parent area
      </Link>
      <BudgetBanner status={status} link={false} />

      <section aria-label="This month" className="space-y-3 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
        <p>
          <span className="text-3xl font-semibold">{euro(status.spent)}</span>
          <span className="ml-2 opacity-70">
            of {euro(status.cap)} in {month}
          </span>
        </p>
        <div
          role="progressbar"
          aria-label="Share of the monthly cap used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="relative h-3 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"
        >
          <div
            className={`h-full rounded-full ${status.level === "stopped" ? "bg-red-600" : status.level === "warning" ? "bg-amber-500" : "bg-blue-600"}`}
            style={{ width: `${pct}%` }}
          />
          <div className="absolute inset-y-0 w-0.5 bg-black/40 dark:bg-white/50" style={{ left: `${WARN_AT * 100}%` }} aria-hidden="true" />
        </div>
        <p className="text-sm opacity-70">
          You get a warning at {WARN_AT * 100}%. At 100% the AI stops until the 1st of next month.
        </p>
        <CapForm cap={status.cap} />
      </section>

      <section aria-label="Which AI" className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
        <ProviderForm
          current={activeProvider(db(), env)}
          options={[
            { value: "anthropic", label: PROVIDER_LABEL.anthropic, models: `${env.TUTOR_MODEL}, ${env.GUARD_MODEL}`, configured: providerConfigured("anthropic") },
            { value: "openai", label: PROVIDER_LABEL.openai, models: `${env.OPENAI_TUTOR_MODEL}, ${env.OPENAI_GUARD_MODEL}`, configured: providerConfigured("openai") },
          ]}
        />
        <p className="text-sm opacity-70">
          Quizzes, marking, topic planning and reading scans and photos use Claude either way. The monthly cap covers both. Compare the cost of each
          below (Per model).
        </p>
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <SpendTable title="Per child" rows={byChild} total={status.spent} />
        <SpendTable title="Per feature" rows={byFeature.map((r) => ({ ...r, label: FEATURE_LABEL[r.label] ?? r.label }))} total={status.spent} />
        <SpendTable title="Per model" rows={byModel} total={status.spent} />
      </div>

      <details className="text-sm">
        <summary className="cursor-pointer opacity-80">How costs are worked out</summary>
        <div className="mt-2 space-y-2">
          <p>
            Every call to Claude or OpenAI records its model and tokens. The cost uses these prices (US dollars per million tokens), converted at{" "}
            {env.USD_EUR_RATE} € per $ (<code>USD_EUR_RATE</code>):
          </p>
          <table className="text-left">
            <thead>
              <tr>
                <th scope="col" className="pr-4">Model</th>
                <th scope="col" className="pr-4">Input</th>
                <th scope="col" className="pr-4">Output</th>
                <th scope="col" className="pr-4">Cache read</th>
                <th scope="col">Cache write</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(priceTable()).map(([model, p]) => (
                <tr key={model}>
                  <td className="pr-4">{model}</td>
                  <td className="pr-4">${p.input}</td>
                  <td className="pr-4">${p.output}</td>
                  <td className="pr-4">${p.cacheRead}</td>
                  <td>${p.cacheWrite}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function SpendTable({ title, rows, total }: { title: string; rows: SpendRow[]; total: number }) {
  return (
    <section aria-label={title} className="space-y-2 rounded-xl border border-black/15 dark:border-white/20 px-4 py-3">
      <h3 className="font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm opacity-70">No AI use this month yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-black/15 dark:border-white/20">
              <th scope="col" className="py-1 font-medium">{title === "Per child" ? "Child" : "Feature"}</th>
              <th scope="col" className="py-1 text-right font-medium">Calls</th>
              <th scope="col" className="py-1 text-right font-medium">Spend</th>
              <th scope="col" className="py-1 text-right font-medium">Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-black/5 dark:border-white/10">
                <th scope="row" className="py-1 font-normal">{r.label}</th>
                <td className="py-1 text-right tabular-nums">{r.calls}</td>
                <td className="py-1 text-right tabular-nums">{euro(r.eur)}</td>
                <td className="py-1 text-right tabular-nums">{total > 0 ? `${Math.round((r.eur / total) * 100)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
