/**
 * Caminho que vai no page_view: nenhum identificador chega ao provedor de analytics.
 *
 * 1. Query e âncora saem sempre (links de convite, confirmação e reset levam token nelas).
 * 2. Regras explícitas por rota: a primeira que casar vale. Rota dinâmica nova do app entra
 *    aqui (e no teste).
 * 3. Rede de segurança em todo segmento: cara de id (uuid, cuid, número, token longo) vira `:id`.
 *    Slug público (`como-escolher-um-plano`) fica: é página, não pessoa.
 */
const RULES: [RegExp, string][] = [
  [/^\/convite\/[^/]+/, "/convite/:token"],
  [/^\/(clientes|pedidos)\/(?!novo(?:\/|$))[^/]+/, "/$1/:id"],
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUID = /^c[a-z0-9]{20,}$/;
const NUMBER = /^\d+$/;
/** Token, hex ou base64url longo. */
const TOKEN = /^[A-Za-z0-9_-]{20,}$/;
/** Palavras minúsculas separadas por hífen: slug legível, não é token. */
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;

function isIdLike(s: string): boolean {
  return UUID.test(s) || CUID.test(s) || NUMBER.test(s) || (TOKEN.test(s) && !SLUG.test(s));
}

export function anonymizePath(input: string): string {
  let path = input.split(/[?#]/)[0] || "/";
  const rule = RULES.find(([pattern]) => pattern.test(path));
  if (rule) path = path.replace(rule[0], rule[1]);
  return path
    .split("/")
    .map((s) => (s && !s.startsWith(":") && isIdLike(s) ? ":id" : s))
    .join("/");
}
