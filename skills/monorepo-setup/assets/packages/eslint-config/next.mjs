// Config de ESLint (flat config, ESLint 9) dos apps Next. Cada app tem um eslint.config.mjs de uma linha:
//   export { default } from '@repo/eslint-config/next';
// e declara `eslint` nas próprias devDependencies (pnpm estrito: o binário precisa estar no app).
// Sem config real o lint "passa" sem lintar nada ou quebra com ESLint de outra major.
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores(['.next/**', 'out/**', 'dist/**', 'next-env.d.ts', 'src/generated/**']),
]);
