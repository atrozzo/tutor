import { describe, expect, it } from "vitest";
import { openDb } from "@/db/client";
import { checkHealth } from "./health";

describe("checkHealth", () => {
  it("reports ok when the database answers", () => {
    const db = openDb(":memory:");
    expect(checkHealth(() => db, "1.2.3")).toEqual({
      status: "ok",
      db: { ok: true },
      version: "1.2.3",
    });
  });

  it("reports an error instead of throwing when the database fails", () => {
    const db = openDb(":memory:");
    db.$client.close();
    const report = checkHealth(() => db, "1.2.3");
    expect(report.status).toBe("error");
    expect(report.db.ok).toBe(false);
    expect(report.db.error).toMatch(/not open/i);
  });
});
