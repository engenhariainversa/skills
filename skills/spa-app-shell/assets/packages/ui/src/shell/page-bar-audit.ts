import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Checagem estática do padrão de painel. Dentro do shell, título, descrição e ações da página
 * ficam na navbar, declarados com `<PageBar>`, e o mesmo título vai para a aba do navegador pela
 * `metadata` da rota. Um `<h1>` no conteúdo ou uma página que nunca declara a barra é título (e
 * quase sempre o botão primário) solto no corpo. Só Node: usado pelo teste de cada app.
 *
 * - `appDir`: raiz do app (com `app/` e `components/`).
 * - `shellRoutes`: grupo de rotas das páginas dentro do shell.
 * - `allowH1`: arquivos (relativos a `appDir`) que podem ter `<h1>`, cada um com o motivo.
 * - `componentsAlias`: prefixo de import dos componentes do app (segue o `paths` do tsconfig).
 * - `requireMetadata`: exige `metadata` ou `generateMetadata` em toda página (desligue fora do Next).
 */
export function auditPageBars({
  appDir,
  shellRoutes = 'app/(shell)',
  allowH1 = {},
  componentsAlias = '@/components/',
  requireMetadata = true,
}: {
  appDir: string;
  shellRoutes?: string;
  allowH1?: Record<string, string>;
  componentsAlias?: string;
  requireMetadata?: boolean;
}) {
  const routeFiles = walk(join(appDir, shellRoutes));
  const pages = routeFiles.filter((f) => /[/\\]page\.tsx$/.test(f));
  const withoutBar = pages
    .filter((page) => !declaresBar(appDir, componentsAlias, page, new Set()))
    .map((f) => relative(appDir, f));
  const withoutTitle = requireMetadata
    ? pages.filter((page) => !hasRouteTitle(readFileSync(page, 'utf8'))).map((f) => relative(appDir, f))
    : [];
  const looseH1 = [...routeFiles, ...walk(join(appDir, 'components'))]
    .filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f))
    .filter((f) => hasH1(readFileSync(f, 'utf8')))
    .map((f) => relative(appDir, f))
    .filter((f) => !(f in allowH1));
  return { pages: pages.map((f) => relative(appDir, f)), withoutBar, withoutTitle, looseH1 };
}

/**
 * `<h1>` escrito à mão ou por um componente de tipografia (`as="h1"`, `role="heading" aria-level={1}`).
 * Comentários não contam: "sem <h1>" num comentário não é título.
 */
export function hasH1(src: string): boolean {
  const code = stripComments(src);
  return /<h1[\s>]/.test(code) || /\bas=\{?["']h1["']/.test(code) || /aria-level=\{?["']?1\b/.test(code);
}

/** Tira `/* … *\/` (inclusive `{/* … *\/}` do JSX) e `// …` do fim de linha. Aproximado, suficiente para a auditoria. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"'`])\/\/.*$/gm, '$1');
}

/** A página exporta o título da aba: `export const metadata` ou `export (async) function generateMetadata`. */
export function hasRouteTitle(src: string): boolean {
  return /export\s+const\s+metadata\b/.test(src) || /export\s+(async\s+)?function\s+generateMetadata\b/.test(src);
}

/** O arquivo renderiza `<PageBar` direto ou por um componente do app que ele importa. */
function declaresBar(appDir: string, alias: string, file: string, seen: Set<string>): boolean {
  if (seen.has(file)) return false;
  seen.add(file);
  const src = readFileSync(file, 'utf8');
  if (/<PageBar[\s>]/.test(src)) return true;
  const escaped = alias.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  for (const [, path] of src.matchAll(new RegExp(`from\\s+["']${escaped}([^"']+)["']`, 'g'))) {
    const target = ['.tsx', '/index.tsx'].map((ext) => join(appDir, 'components', `${path}${ext}`)).find(existsSync);
    if (target && declaresBar(appDir, alias, target, seen)) return true;
  }
  return false;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
