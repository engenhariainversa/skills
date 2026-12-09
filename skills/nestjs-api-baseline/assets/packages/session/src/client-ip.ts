import 'server-only';
import { headers } from 'next/headers';

/** Primeiro salto de `x-forwarded-for` (posto pelo nginx do proxy), senão `x-real-ip`. */
export function clientIpFrom(get: (name: string) => string | null): string {
  const forwarded = get('x-forwarded-for')?.split(',')[0]?.trim();
  return forwarded || get('x-real-ip')?.trim() || 'unknown';
}

/**
 * `fetch` do servidor Next para a API: repassa o IP do navegador em `x-client-ip` e prova que
 * é servidor nosso com `x-internal-secret`. Sem isso, todo SSR e server action conta no balde
 * de um IP só (o do container) e o rate limit anônimo trava o site inteiro.
 * Só a API confia nesse par, e só com o segredo certo (veja `ipTracker` no backend).
 */
export function proxyFetch(baseFetch: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    const incoming = await headers();
    const h = new Headers(init?.headers);
    h.set('x-client-ip', clientIpFrom((name) => incoming.get(name)));
    const secret = process.env.INTERNAL_PROXY_SECRET;
    if (secret) h.set('x-internal-secret', secret);
    return baseFetch(input, { ...init, headers: h });
  };
}

/** URL da API para chamadas do servidor: rede interna do compose quando houver, senão a pública. */
export function apiUrl(): string {
  const url = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL;
  if (!url) throw new Error('API_URL / NEXT_PUBLIC_API_URL não definida');
  return url;
}
