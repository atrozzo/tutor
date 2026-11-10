/**
 * A plain HTML form post (not a server action), so logging out reloads the
 * whole page and clears everything the browser kept of the previous user.
 */
export function LogoutButton() {
  return (
    <form method="post" action="/logout">
      <button
        type="submit"
        className="rounded-lg border border-black/20 dark:border-white/25 px-4 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10"
      >
        Log out
      </button>
    </form>
  );
}
