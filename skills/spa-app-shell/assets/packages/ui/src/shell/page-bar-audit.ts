import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Checagem estática do padrão de painel. Dentro do shell, o título de uma página é o último
 * crumb e as ações ficam à direita da topbar, ambos declarados com `<PageBar>`. Um `<h1>` no corpo
 * ou uma página que nunca declara a barra é título (e quase sempre o botão primário) solto no
 * conteúdo. Só Node: usado pelo teste de cada app.
 *
 * - `appDir`: raiz do app (com `app/` e `components/`).
 * - `shellRoutes`: grupo de rotas das páginas dentro do shell.
 * - `allowH1`: arquivos (relativos a `appDir`) que podem ter `<h1>`, cada um com o motivo.
 * - `componentsAlias`: prefixo de import dos componentes do app (segue o `paths` do tsconfig).
 */
export function auditPageBars({
  appDir,
  shellRoutes = 'app/(shell)',
  allowH1 = {},
  componentsAlias = '@/components/',
}: {
  appDir: string;
  shellRoutes?: string;
  allowH1?: Record<string, string>;
  componentsAlias?: string;
}) {
  const routeFiles = walk(join(appDir, shellRoutes));
  const pages = routeFiles.filter((f) => /[/\\]page\.tsx$/.test(f));
  const withoutBar = pages
    .filter((page) => !declaresBar(appDir, componentsAlias, page, new Set()))
    .map((f) => relative(appDir, f));
  const looseH1 = [...routeFiles, ...walk(join(appDir, 'components'))]
    .filter((f) => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f))
    .filter((f) => /<h1[\s>]/.test(readFileSync(f, 'utf8')))
    .map((f) => relative(appDir, f))
    .filter((f) => !(f in allowH1));
  return { pages: pages.map((f) => relative(appDir, f)), withoutBar, looseH1 };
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
