import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetLastGood, withLastGood } from "@/lib/last-good";

const PROD = { NODE_ENV: "production" };
const BUILD = { NODE_ENV: "production", NEXT_PHASE: "phase-production-build" };

describe("withLastGood", () => {
  beforeEach(() => {
    resetLastGood();
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("serve a última resposta boa quando a API cai", async () => {
    expect(await withLastGood("posts", async () => ["a"], [])).toEqual(["a"]);
    expect(await withLastGood("posts", () => Promise.reject(new Error("fora")), [])).toEqual(["a"]);
  });

  it("sem resposta anterior cai no fallback", async () => {
    expect(await withLastGood("vazio", () => Promise.reject(new Error("fora")), [], { env: PROD })).toEqual([]);
  });

  it("strict sobe o erro em produção, mas nunca no build", async () => {
    const fail = () => Promise.reject(new Error("fora"));
    await expect(withLastGood("post:x", fail, null, { strict: true, env: PROD })).rejects.toThrow("fora");
    expect(await withLastGood("post:x", fail, null, { strict: true, env: BUILD })).toBeNull();
  });
});
