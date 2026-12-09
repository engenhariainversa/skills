const HOST_RE = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCALHOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Domínio permitido como digitado no painel: `blog.example.com` ou `*.example.com` (qualquer
 * subdomínio, não o apex). `https://blog.example.com/` colado vira só o host. Null se não é domínio.
 */
export function cleanAllowedDomain(input: string): string | null {
  let d = input.trim().toLowerCase();
  if (d.startsWith('https://')) d = d.slice('https://'.length).replace(/\/$/, '');
  const wildcard = d.startsWith('*.');
  const host = wildcard ? d.slice(2) : d;
  if (!HOST_RE.test(host)) return null;
  return wildcard ? `*.${host}` : host;
}

/**
 * Origem da página que chamou: `Origin`, ou a origem do `Referer` quando não há Origin.
 * Os dois são forjáveis fora do navegador: isto barra páginas de outros sites, nunca um servidor.
 */
export function requestOrigin(headers: { origin?: string; referer?: string }): string | null {
  for (const raw of [headers.origin, headers.referer]) {
    if (!raw || raw === 'null') continue;
    try {
      const url = new URL(raw);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch {
      /* não é URL: tenta o próximo */
    }
  }
  return null;
}

/** https na porta padrão e host na lista (exato, ou subdomínio de um `*.`); localhost só em dev. */
export function isOriginAllowed(origin: string, allowedDomains: string[], allowLocalhost: boolean): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (LOCALHOSTS.includes(url.hostname)) return allowLocalhost;
  if (url.protocol !== 'https:' || url.port) return false;
  return allowedDomains.some((d) => (d.startsWith('*.') ? url.hostname.endsWith(d.slice(1)) : url.hostname === d));
}
