import path from "node:path";
import { describe, expect, it } from "vitest";
import { dataPaths, loadEnv } from "./env";

describe("loadEnv", () => {
  it("uses defaults when nothing is set", () => {
    const env = loadEnv({});
    expect(env).toMatchObject({
      DATA_DIR: "./data",
      TUTOR_MODEL: "claude-sonnet-5-5",
      GUARD_MODEL: "claude-haiku-5-5",
      MONTHLY_COST_CAP_EUR: 40,
      PASS_MARK: 70,
    });
  });

  it("parses numbers from strings and rejects bad values", () => {
    expect(loadEnv({ PASS_MARK: "80" }).PASS_MARK).toBe(80);
    expect(() => loadEnv({ PASS_MARK: "150" })).toThrow();
  });
});

describe("dataPaths", () => {
  it("puts the database and uploads under DATA_DIR", () => {
    const p = dataPaths({ DATA_DIR: "/data" });
    expect(p.dbFile).toBe(path.join("/data", "db", "tutor.sqlite"));
    expect(p.uploadsDir).toBe(path.join("/data", "uploads"));
  });
});
