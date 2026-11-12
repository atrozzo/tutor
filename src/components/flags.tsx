import Link from "next/link";
import { acknowledgeFlagAction } from "@/app/actions/flags";
import { VERDICT_LABEL, type FlaggedMessage, type FlaggedVerdict } from "@/lib/flags";
import { formatDateTime } from "@/lib/format";

const VERDICT_STYLE: Record<FlaggedVerdict, { icon: string; className: string }> = {
  wellbeing: { icon: "♥", className: "bg-rose-600 text-white" },
  unsafe: { icon: "⛔", className: "bg-red-700 text-white" },
  off_topic: { icon: "↪", className: "bg-black/10 dark:bg-white/15" },
};

/** The verdict as an icon and a word, never colour alone. */
export function VerdictBadge({ verdict }: { verdict: FlaggedVerdict }) {
  const style = VERDICT_STYLE[verdict];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${style.className}`}>
      <span aria-hidden="true">{style.icon}</span>
      {VERDICT_LABEL[verdict]}
    </span>
  );
}

export function AcknowledgeButton({ messageId, label = "Mark as seen" }: { messageId: number; label?: string }) {
  return (
    <form action={acknowledgeFlagAction}>
      <input type="hidden" name="messageId" value={messageId} />
      <button type="submit" className="rounded-md border border-current px-3 py-1 text-sm">
        {label}
      </button>
    </form>
  );
}

/**
 * Well-being flags not yet acknowledged (S25): highlighted at the top of the
 * parent's pages until the parent marks each one as seen.
 */
export function WellbeingAlerts({ flags, logHref = "/admin/flags" }: { flags: FlaggedMessage[]; logHref?: string }) {
  if (flags.length === 0) return null;
  return (
    <section
      aria-label="Well-being alerts"
      className="space-y-3 rounded-xl border-2 border-rose-600 bg-rose-500/10 px-4 py-3"
    >
      <p className="font-semibold">
        <span aria-hidden="true">♥ </span>
        {flags.length === 1 ? "A message may need your attention" : `${flags.length} messages may need your attention`}
      </p>
      <p className="text-sm opacity-80">
        The tutor noticed signs that your child might be upset or worried. It replied kindly and suggested talking to you or another
        trusted adult (and Childline). Have a look, check in with them, then mark each one as seen.
      </p>
      <ul className="space-y-2">
        {flags.map((f) => (
          <li key={f.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-white/60 dark:bg-black/20 px-3 py-2">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm">
                <strong>{f.studentName}</strong> · {formatDateTime(f.createdAt)} · {f.subjectName}: {f.topicTitle}
              </p>
              <blockquote className="whitespace-pre-wrap break-words">“{f.content}”</blockquote>
            </div>
            <AcknowledgeButton messageId={f.id} />
          </li>
        ))}
      </ul>
      <Link href={logHref} className="inline-block text-sm underline">
        All flagged messages →
      </Link>
    </section>
  );
}
