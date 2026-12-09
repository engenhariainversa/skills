import { describe, expect, it } from "vitest";
import { anonymizePath } from "@/lib/anonymize-path";

describe("anonymizePath", () => {
  it("troca ids e tokens por marcadores", () => {
    expect(anonymizePath("/convite/9f2c1a7e-token")).toBe("/convite/:token");
    expect(anonymizePath("/clientes/cm123abc")).toBe("/clientes/:id");
    expect(anonymizePath("/clientes/cm123abc/historico")).toBe("/clientes/:id/historico");
    expect(anonymizePath("/faturas/550e8400-e29b-41d4-a716-446655440000")).toBe("/faturas/:id");
    expect(anonymizePath("/faturas/42/itens/7")).toBe("/faturas/:id/itens/:id");
  });

  it("tira query e âncora", () => {
    expect(anonymizePath("/reset?token=abc#topo")).toBe("/reset");
    expect(anonymizePath("?x=1")).toBe("/");
  });

  it("mantém rotas fixas e slugs públicos", () => {
    for (const path of ["/", "/clientes", "/clientes/novo", "/precos", "/blog/como-escolher-um-plano-em-2026"]) {
      expect(anonymizePath(path)).toBe(path);
    }
  });
});
