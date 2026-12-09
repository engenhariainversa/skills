import { NextResponse } from 'next/server';

/**
 * 307 para um caminho do mesmo site com `Location` RELATIVO.
 *
 * Nunca monte com `req.url`: o servidor standalone (`HOSTNAME=0.0.0.0`) atrás do proxy enxerga o
 * próprio bind, e `new URL(path, req.url)` manda o navegador para `https://0.0.0.0:<porta>`.
 * Diferente do middleware, route handler não tem o redirect absoluto relativizado pelo Next.
 */
export function redirectToPath(path: string): NextResponse {
  return new NextResponse(null, { status: 307, headers: { location: path } });
}

const SAME_SITE_PATH = /^\/(?![/\\])/;
const ORIGIN = 'http://same-origin.invalid';

/**
 * Só caminho do mesmo site (`/x`; não `//host`, `/\host` nem URL absoluta) vale como destino
 * de `?next=`; o resto vira `fallback`. Confere DE NOVO depois de normalizar: `/.//evil.com`
 * vira `//evil.com` na resolução de dot-segments.
 */
export function safeNext(value: string | null | undefined, fallback: string): string {
  if (!value || value.length > 512 || !SAME_SITE_PATH.test(value)) return fallback;
  try {
    const url = new URL(value, ORIGIN);
    if (url.origin !== ORIGIN) return fallback;
    return SAME_SITE_PATH.test(url.pathname) ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch {
    return fallback;
  }
}
