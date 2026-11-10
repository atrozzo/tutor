/**
 * Runs once when the Next.js server starts, before it handles requests.
 * Creates the data folders and applies database migrations (story S01).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initStorage } = await import("./db");
    initStorage();
    console.log("[tutor] storage ready, migrations applied");
  }
}
