import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { sessions, users } from "@/db/schema";
import { testDb } from "@/test/db";
import { accessRedirect } from "./access";
import {
  authenticate,
  createInitialAccounts,
  hasAccounts,
  listLoginProfiles,
  LOCKOUT_MS,
  MAX_FAILED_ATTEMPTS,
  SetupAlreadyDoneError,
} from "./accounts";
import { hashSecret, verifySecret } from "./password";
import { createSession, deleteSession, purgeExpiredSessions, SESSION_TTL_MS, validateSession } from "./sessions";
import { SetupSchema, setupInputFromForm, type SetupInput } from "./validation";

const SETUP: SetupInput = {
  parent: { displayName: "Angelo", password: "parent-pass-1", confirmPassword: "parent-pass-1" },
  students: [
    { displayName: "Luca", schoolYear: "3rd Year", secretKind: "pin", secret: "1234" },
    { displayName: "Sofia", schoolYear: "5th Year", secretKind: "password", secret: "sofia-pass-1" },
  ],
};

describe("password hashing", () => {
  it("verifies the right secret and rejects a wrong one", async () => {
    const hash = await hashSecret("1234");
    expect(hash).toMatch(/^scrypt\$/);
    expect(hash).not.toContain("1234$");
    expect(await verifySecret("1234", hash)).toBe(true);
    expect(await verifySecret("1235", hash)).toBe(false);
  });

  it("uses a random salt, so the same secret hashes differently", async () => {
    expect(await hashSecret("same")).not.toBe(await hashSecret("same"));
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifySecret("x", "plaintext")).toBe(false);
  });
});

describe("setup validation", () => {
  it("accepts a valid setup", () => {
    expect(SetupSchema.safeParse(SETUP).success).toBe(true);
  });

  it("rejects mismatched parent passwords, short PINs and duplicate names", () => {
    const bad = {
      parent: { displayName: "Sam", password: "parent-pass-1", confirmPassword: "different" },
      students: [
        { displayName: "Sam", schoolYear: "1st Year", secretKind: "pin", secret: "12" },
        { displayName: "Ann", schoolYear: "2nd Year", secretKind: "password", secret: "short" },
      ],
    };
    const r = SetupSchema.safeParse(bad);
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(
      expect.arrayContaining(["parent.confirmPassword", "students.0.secret", "students.1.secret", "students"]),
    );
  });

  it("reads the flat form field names", () => {
    const form = new FormData();
    form.set("parent.displayName", "Angelo");
    form.set("students.1.secretKind", "pin");
    const input = setupInputFromForm(form);
    expect(input.parent.displayName).toBe("Angelo");
    expect(input.students[1].secretKind).toBe("pin");
  });
});

describe("first-run setup", () => {
  it("creates one parent and two students with hashed secrets", async () => {
    const db = testDb();
    expect(hasAccounts(db)).toBe(false);

    const created = await createInitialAccounts(db, SETUP);
    expect(created.map((u) => [u.role, u.displayName])).toEqual([
      ["parent", "Angelo"],
      ["student", "Luca"],
      ["student", "Sofia"],
    ]);
    expect(hasAccounts(db)).toBe(true);

    const rows = db.select().from(users).all();
    for (const row of rows) {
      expect(row.secretHash).toMatch(/^scrypt\$/);
      expect(row.secretHash).not.toContain("1234");
    }
  });

  it("refuses to run a second time", async () => {
    const db = testDb();
    await createInitialAccounts(db, SETUP);
    await expect(createInitialAccounts(db, SETUP)).rejects.toBeInstanceOf(SetupAlreadyDoneError);
    expect(db.select().from(users).all()).toHaveLength(3);
  });

  it("login profiles expose names and roles but no secrets", async () => {
    const db = testDb();
    await createInitialAccounts(db, SETUP);
    const profiles = listLoginProfiles(db);
    expect(profiles[0]).toEqual({ id: expect.any(Number), displayName: "Angelo", role: "parent", secretKind: "password" });
    for (const p of profiles) expect(p).not.toHaveProperty("secretHash");
  });
});

describe("authenticate", () => {
  async function setup() {
    const db = testDb();
    const [parent, luca] = await createInitialAccounts(db, SETUP);
    return { db, parent, luca };
  }

  it("signs in with the right PIN or password", async () => {
    const { db, parent, luca } = await setup();
    expect((await authenticate(db, luca.id, "1234")).ok).toBe(true);
    expect((await authenticate(db, parent.id, "parent-pass-1")).ok).toBe(true);
  });

  it("rejects a wrong secret and an unknown user", async () => {
    const { db, luca } = await setup();
    expect(await authenticate(db, luca.id, "0000")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate(db, 9999, "1234")).toEqual({ ok: false, reason: "invalid" });
  });

  it(`locks the account for ${LOCKOUT_MS / 60000} minutes after ${MAX_FAILED_ATTEMPTS} wrong tries`, async () => {
    const { db, luca } = await setup();
    const t0 = new Date("2026-11-10T10:00:00Z");
    for (let i = 1; i < MAX_FAILED_ATTEMPTS; i++) {
      expect((await authenticate(db, luca.id, "0000", t0)).ok).toBe(false);
    }
    const locked = await authenticate(db, luca.id, "0000", t0);
    expect(locked).toMatchObject({ ok: false, reason: "locked" });

    // Even the right PIN is refused while locked...
    const during = new Date(t0.getTime() + LOCKOUT_MS - 1000);
    expect(await authenticate(db, luca.id, "1234", during)).toMatchObject({ ok: false, reason: "locked" });

    // ...and works again once the lock expires.
    const after = new Date(t0.getTime() + LOCKOUT_MS + 1000);
    expect((await authenticate(db, luca.id, "1234", after)).ok).toBe(true);
  });

  it("counts every failure even when wrong attempts arrive at the same time", async () => {
    const { db, luca } = await setup();
    const results = await Promise.all(
      Array.from({ length: MAX_FAILED_ATTEMPTS }, () => authenticate(db, luca.id, "0000")),
    );
    expect(results.some((r) => !r.ok && r.reason === "locked")).toBe(true);
    expect(await authenticate(db, luca.id, "1234")).toMatchObject({ ok: false, reason: "locked" });
  });

  it("resets the failure count after a successful sign-in", async () => {
    const { db, luca } = await setup();
    await authenticate(db, luca.id, "0000");
    await authenticate(db, luca.id, "1234");
    expect(db.select().from(users).where(eq(users.id, luca.id)).get()!.failedAttempts).toBe(0);
  });
});

describe("sessions", () => {
  it("validates a fresh session and stores only a hash of the token", async () => {
    const db = testDb();
    const [, luca] = await createInitialAccounts(db, SETUP);
    const { token, expiresAt } = createSession(db, luca.id);

    expect(validateSession(db, token)?.displayName).toBe("Luca");
    const stored = db.select().from(sessions).all();
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).not.toBe(token);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(SESSION_TTL_MS - 5000);
  });

  it("lasts 30 days, then expires", async () => {
    const db = testDb();
    const [, luca] = await createInitialAccounts(db, SETUP);
    const t0 = new Date("2026-11-10T10:00:00Z");
    const { token } = createSession(db, luca.id, t0);

    expect(validateSession(db, token, new Date(t0.getTime() + 29 * 86_400_000))).not.toBeNull();
    expect(validateSession(db, token, new Date(t0.getTime() + 31 * 86_400_000))).toBeNull();

    purgeExpiredSessions(db, new Date(t0.getTime() + 31 * 86_400_000));
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  it("rejects unknown tokens and ends the session on logout", async () => {
    const db = testDb();
    const [, luca] = await createInitialAccounts(db, SETUP);
    const { token } = createSession(db, luca.id);

    expect(validateSession(db, "not-a-real-token")).toBeNull();
    expect(validateSession(db, undefined)).toBeNull();
    deleteSession(db, token);
    expect(validateSession(db, token)).toBeNull();
  });
});

describe("accessRedirect", () => {
  const parent = { role: "parent" as const };
  const student = { role: "student" as const };

  it("sends everyone to setup before accounts exist", () => {
    expect(accessRedirect({ hasAccounts: false, user: null })).toBe("/setup");
  });

  it("sends signed-out visitors to login", () => {
    expect(accessRedirect({ hasAccounts: true, user: null }, "parent")).toBe("/login");
  });

  it("keeps students out of parent pages (redirects to their own home)", () => {
    expect(accessRedirect({ hasAccounts: true, user: student }, "parent")).toBe("/learn");
  });

  it("sends the parent from student pages to the parent area", () => {
    expect(accessRedirect({ hasAccounts: true, user: parent }, "student")).toBe("/admin");
  });

  it("allows the right role", () => {
    expect(accessRedirect({ hasAccounts: true, user: parent }, "parent")).toBeNull();
    expect(accessRedirect({ hasAccounts: true, user: student }, "student")).toBeNull();
  });
});
