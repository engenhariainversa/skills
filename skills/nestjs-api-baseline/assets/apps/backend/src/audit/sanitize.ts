/**
 * A auditoria guarda o fato (quem, o quê, em qual alvo), nunca senha, token, hash, segredo ou
 * conteúdo. Chaves sensíveis saem em qualquer profundidade; valores com cara de JWT ou Bearer
 * saem mesmo sob chave inocente. Tamanho e profundidade limitados.
 */
const SENSITIVE_KEY = /(password|senha|secret|token|authorization|cookie|hash|salt|otp|content|body|buffer|base64)/i;
const SENSITIVE_VALUE = /^(bearer\s+\S+|ey[a-z0-9_-]{10,}\.[a-z0-9_-]{10,}\.[a-z0-9_-]{10,})$/i;
const MAX_STRING = 500;
const MAX_DEPTH = 4;

export function sanitizeMetadata(value: Record<string, unknown>): Record<string, unknown> {
  return (clean(value, 0) as Record<string, unknown> | undefined) ?? {};
}

function clean(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    if (SENSITIVE_VALUE.test(value.trim())) return undefined;
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (depth >= MAX_DEPTH) return undefined;
  if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1)).filter((item) => item !== undefined);
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY.test(key)) continue;
      const cleaned = clean(item, depth + 1);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return undefined;
}
