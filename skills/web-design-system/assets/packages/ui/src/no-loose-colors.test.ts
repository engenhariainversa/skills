import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Cor nasce no @repo/brand e em mais nenhum lugar. Este teste varre apps/ e packages/ (menos o
 * brand) atrás de cor solta: hex, rgb()/hsl()/oklch() literais e classes de paleta crua do
 * Tailwind (`bg-blue-500`, `text-gray-600`, `bg-white`). Uma cor solta não troca com o tema, foge
 * do contraste conferido e é por onde a interface começa a parecer remendada.
 *
 * Exceção legítima (ex.: e-mail HTML, next/og, que não leem variável CSS): importe o hex de
 * `@repo/brand` (`colors.light.primary`). Se ainda assim precisar, marque a linha com
 * `// cor-ok: <motivo>` (ou `/* cor-ok: <motivo> *\/` no CSS). Sem motivo não vale.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SCAN = ['apps', 'packages'];
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', '.turbo', 'coverage', 'ios', 'android', '.expo', 'out']);
const SKIP_PATHS = ['packages/brand/', 'packages/ui/src/no-loose-colors.test.ts'];
const EXT = /\.(tsx?|jsx?|css|mdx)$/;

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const PREFIX = 'bg|text|border|border-[trblxy]|ring|ring-offset|outline|fill|stroke|from|via|to|divide|shadow|decoration|accent|caret|placeholder';

const RULES: { name: string; re: RegExp }[] = [
  { name: 'hex', re: /(?<![\w&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/ },
  { name: 'função de cor', re: /\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(\s*[\d.]/ },
  { name: 'paleta crua do Tailwind', re: new RegExp(`(?<![\\w-])(?:[a-z-]+:)*(?:${PREFIX})-(?:(?:${PALETTE})-\\d{2,3}|white|black)(?:/\\d+)?(?![\\w-])`) },
];

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (SKIP_DIRS.has(name)) return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : EXT.test(name) ? [path] : [];
  });
}

function findLooseColors(): string[] {
  const hits: string[] = [];
  for (const file of SCAN.flatMap((d) => walk(join(ROOT, d)))) {
    const rel = relative(ROOT, file).replaceAll('\\', '/');
    if (SKIP_PATHS.some((p) => rel.startsWith(p))) continue;
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/cor-ok:\s*\S/.test(line)) return;
        for (const { name, re } of RULES) {
          const m = line.match(re);
          if (m) hits.push(`${rel}:${i + 1} ${name}: ${m[0].trim()}`);
        }
      });
  }
  return hits;
}

describe('cores só pelo @repo/brand', () => {
  it('nenhuma cor solta em apps/ e packages/', () => {
    expect(findLooseColors(), 'troque pelo token semântico (docs/brand.md) ou crie o token no brand').toEqual([]);
  });
});
