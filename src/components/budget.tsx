import Link from "next/link";
import type { BudgetStatus } from "@/lib/ai/budget";

export const euro = (n: number) => `€${n.toFixed(2)}`;

/** At 80% of the monthly cap the parent sees a warning; at 100% that AI is paused (S27). */
export function BudgetBanner({ status, link = true }: { status: BudgetStatus; link?: boolean }) {
  if (status.level === "ok") return null;
  const stopped = status.level === "stopped";
  return (
    <section
      aria-label="AI spending"
      className={`space-y-1 rounded-xl border-2 px-4 py-3 ${stopped ? "border-red-700 bg-red-500/10" : "border-amber-600 bg-amber-500/10"}`}
    >
      <p className="font-semibold">
        <span aria-hidden="true">{stopped ? "⛔ " : "⚠ "}</span>
        {stopped ? "The AI is paused: this month's cap is used up" : `${Math.round(status.fraction * 100)}% of this month's AI cap used`}
      </p>
      <p className="text-sm">
        {euro(status.spent)} of {euro(status.cap)} this month.{" "}
        {stopped
          ? "The tutor, quizzes and topic planning stop until the 1st of next month, or until you raise the cap."
          : "When it reaches 100%, the tutor stops until next month."}{" "}
        {link && (
          <Link href="/admin/usage" className="underline">
            AI usage and cap →
          </Link>
        )}
      </p>
    </section>
  );
}
