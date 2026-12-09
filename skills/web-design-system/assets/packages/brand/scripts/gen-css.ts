// Regrava src/theme.css a partir de src/tokens.ts: `pnpm --filter @repo/brand gen:css` (roda com tsx).
// Contraste junto: `pnpm --filter @repo/brand contrast` imprime a tabela AA para o docs/brand.md.
import { writeFileSync } from 'node:fs';
import { renderThemeCss } from '../src/render-css';

const out = new URL('../src/theme.css', import.meta.url);
writeFileSync(out, renderThemeCss());
console.log(`theme.css gerado em ${out.pathname}`);
