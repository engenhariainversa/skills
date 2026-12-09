import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Confere o HTML do `next build`: rode `pnpm --filter <landing> build` antes. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["rendered/**/*.test.ts"], environment: "node" },
});
