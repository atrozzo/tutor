import { logoutAction } from "@/app/actions/auth";

export function LogoutButton() {
  return (
    <form action={logoutAction}>
      <button
        type="submit"
        className="rounded-lg border border-black/20 dark:border-white/25 px-4 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10"
      >
        Log out
      </button>
    </form>
  );
}
