import { setArchivedAction } from "@/app/actions/subjects";

/** Archive (hide from the student) or restore a subject. */
export function ArchiveButton({ id, archived, label }: { id: number; archived: boolean; label: string }) {
  return (
    <form action={setArchivedAction}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="archived" value={String(!archived)} />
      <button
        type="submit"
        aria-label={`${archived ? "Restore" : "Archive"} ${label}`}
        className="rounded-md border border-black/20 dark:border-white/25 px-3 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/10"
      >
        {archived ? "Restore" : "Archive"}
      </button>
    </form>
  );
}
