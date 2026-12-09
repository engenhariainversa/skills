// @vitest-environment node
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

/**
 * Alternativa ao SDK de terceiro: script de analytics próprio, sem cookie (nada gravado no
 * aparelho; o backend deriva um hash diário do visitante com salt rotativo e descarta o IP).
 * O orçamento de tamanho é contrato: dependência nova que estoura reprova aqui.
 * Fica em `packages/analytics/src/`, ao lado do `standalone.ts` (o script servido).
 */
describe("script de analytics", () => {
  it("fica abaixo de 2 KB gzip", async () => {
    const out = await build({
      entryPoints: [`${__dirname}/standalone.ts`],
      bundle: true,
      minify: true,
      format: "iife",
      target: "es2019",
      legalComments: "none",
      write: false,
    });
    expect(gzipSync(out.outputFiles[0]!.contents).length).toBeLessThan(2048);
  });
});
