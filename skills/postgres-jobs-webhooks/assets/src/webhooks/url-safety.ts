import { lookup as dnsLookup, type LookupAddress, type LookupOptions } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * Anti-SSRF para URL de terceiro (webhook de saída, "buscar esta URL", preview de link).
 * Duas camadas (references/ssrf.md):
 * 1. `validateUrl` na criação/edição E de novo a cada envio: esquema, userinfo, porta, forma
 *    do host. IP literal é recusado aqui porque o Node não chama `lookup` para IP literal.
 * 2. `safeLookup` no próprio request: resolve, recusa se QUALQUER endereço for privado e
 *    entrega ao socket exatamente os endereços conferidos (fecha o DNS rebinding).
 * `allowPrivate` só fora de produção (localhost e rede do docker em dev e testes).
 */

export const URL_MAX_LENGTH = 2048;
const BLOCKED_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa'];

export class SsrfBlockedError extends Error {
  readonly code = 'ssrf_blocked';
  constructor() {
    super('destination resolves to a private or reserved address');
    this.name = 'SsrfBlockedError';
  }
}

export function allowPrivateFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.WEBHOOKS_ALLOW_PRIVATE_URLS === '1' && env.NODE_ENV !== 'production';
}

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, metadata de nuvem (169.254.169.254)
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reservado + broadcast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b:1::', 48], // NAT64 de uso local
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:db8::', 32], // documentação
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (obsoleto)
  ['ff00::', 8], // multicast
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** IPv4 embutido em IPv6: ::ffff:a.b.c.d (mapeado), ::a.b.c.d, NAT64 64:ff9b::/96 e 6to4 2002::/16. */
function embeddedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const dotted = /^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (dotted) return dotted[1]!;
  const hex = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower) ?? /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(lower);
  if (!hex) return null;
  const hi = parseInt(hex[1]!, 16);
  const lo = parseInt(hex[2]!, 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** Só endereço unicast roteável na internet. Qualquer coisa que não é IP conta como privada. */
export function isPublicAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').split('%')[0]!;
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) {
    const v4 = embeddedIpv4(ip);
    if (v4) return isPublicAddress(v4);
    return !blocked.check(ip, 'ipv6');
  }
  return false;
}

function isLoopback(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  return ip === '::1' || /^127\./.test(ip) || /^::ffff:127\./.test(ip);
}

function normalizeHost(hostname: string): string {
  let host = hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  return host.replace(/\.+$/, '');
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; error: 'URL_INVALID' };

/**
 * Regras de forma. Produção: só https, sem usuário:senha na URL, porta padrão ou >= 1024,
 * sem IP literal, sem localhost nem sufixo interno. `allowPrivate`: aceita http e loopback.
 */
export function validateUrl(raw: string, opts: { allowPrivate: boolean }): UrlCheck {
  const invalid = { ok: false, error: 'URL_INVALID' } as const;
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > URL_MAX_LENGTH) return invalid;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return invalid;
  }
  if (url.protocol !== 'https:' && !(opts.allowPrivate && url.protocol === 'http:')) return invalid;
  if (url.username !== '' || url.password !== '') return invalid;
  if (url.port !== '') {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return invalid;
  }
  const host = normalizeHost(url.hostname);
  if (host === '') return invalid;
  // O parser WHATWG já converte 0x7f.1, 2130706433 e 0177.0.0.1 para IPv4 com pontos.
  if (isIP(host) !== 0) return opts.allowPrivate && isLoopback(host) ? { ok: true, url } : invalid;
  if (host === 'localhost') return opts.allowPrivate ? { ok: true, url } : invalid;
  if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return invalid;
  return { ok: true, url };
}

export type HostResolver = (hostname: string, family?: number) => Promise<LookupAddress[]>;

const defaultResolver: HostResolver = (hostname, family) =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, family: family ?? 0 }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

/**
 * `lookup` para http(s).request: resolve todos os endereços, falha com SsrfBlockedError se
 * algum for privado (ou se nenhum voltou) e devolve ao socket os mesmos endereços conferidos.
 */
export function safeLookup(opts: { allowPrivate: boolean }, resolve: HostResolver = defaultResolver): LookupFunction {
  return (hostname: string, options: LookupOptions, callback) => {
    const family = typeof options?.family === 'number' ? options.family : undefined;
    resolve(hostname, family).then(
      (addresses) => {
        const list = (Array.isArray(addresses) ? addresses : []).map(({ address, family: f }) => ({ address, family: f }));
        const ok = list.length > 0 && (opts.allowPrivate || list.every(({ address }) => isPublicAddress(address)));
        if (!ok) {
          callback(new SsrfBlockedError(), '', undefined as never);
          return;
        }
        if (options?.all) callback(null, list);
        else callback(null, list[0]!.address, list[0]!.family);
      },
      (err: NodeJS.ErrnoException) => callback(err, '', undefined as never),
    );
  };
}
