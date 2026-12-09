// Mascarador de dados pessoais para TODA saída de ferramenta MCP (e de log que vá para IA).
// Duas camadas:
//   1. por nome do campo (cpf, email, phone...): mascara qualquer formato guardado;
//   2. texto livre: regex em toda string, para o que escapou da camada 1.
// Preserva UUID e datas ISO (ids e datas não são dados pessoais e o modelo precisa deles).
// Padrões brasileiros (CPF, CNPJ, telefone com DDD); troque/adicione os do seu país.

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const ISO_DATE = '\\d{4}-\\d{2}-\\d{2}(?:T[\\d:.]+(?:Z|[+-]\\d{2}:?\\d{2})?)?';
const EMAIL = '[\\p{L}\\p{N}._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}';
// Separador opcional em tudo: gente digita de muitos jeitos e um formato esquecido é vazamento.
// Qualquer espaço menos quebra de linha (tab, NBSP), para nunca casar através de linhas.
const SP = '[^\\S\\r\\n]';
const sep = (...chars: string[]) => `(?:[${chars.join('')}]|${SP})?`;
const CNPJ = `\\d{2}${sep('.')}\\d{3}${sep('.')}\\d{3}${sep('/')}\\d{4}${sep('-')}\\d{2}`;
const CPF = `\\d{3}${sep('.')}\\d{3}${sep('.')}\\d{3}${sep('\\-', '.')}\\d{2}`;
const PHONE = `(?:\\+?55${sep('\\-')})?(?:\\(0?\\d{2}\\)|0?\\d{2})${sep('\\-')}9?${sep('\\-')}\\d{4}${sep('\\-')}\\d{4}`;

// A ordem da alternância é a precedência: protegidos primeiro, depois e-mail, CNPJ, CPF, telefone.
// Sequência de dígitos não pode encostar em letra/dígito: ids colados em letras sobrevivem.
const L = '(?<![A-Za-z0-9])';
const R = '(?![A-Za-z0-9])';
const PATTERN = new RegExp(
  [
    `(?<keep>(?<![\\w-])(?:${UUID}|${ISO_DATE})(?![\\w-]))`,
    `(?<email>${EMAIL})`,
    `(?<cnpj>${L}${CNPJ}${R})`,
    `(?<cpf>${L}${CPF}${R})`,
    `(?<phone>${L}${PHONE}${R})`,
  ].join('|'),
  'gu',
);

const digits = (v: string) => v.replace(/\D/g, '');

export const maskCpf = (v: string) => `***.***.***-${digits(v).slice(-2)}`;
export const maskCnpj = (v: string) => `**.***.***/****-${digits(v).slice(-2)}`;
export const maskEmail = (v: string) => `${v.slice(0, 1)}***${v.slice(v.lastIndexOf('@'))}`;

export function maskPhone(v: string): string {
  let d = digits(v);
  if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  return `(**) ${d.length === 11 ? '*****' : '****'}-${d.slice(-4)}`;
}

export function isValidCpf(v: string): boolean {
  const d = digits(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(d[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/** 11 dígitos soltos: CPF se o dígito verificador fecha, senão celular, senão CPF mesmo assim (na dúvida, mascara). */
function maskBare11(v: string): string {
  if (isValidCpf(v)) return maskCpf(v);
  if (/^[1-9][1-9]9\d{8}$/.test(v)) return maskPhone(v);
  return maskCpf(v);
}

export function maskText(v: string): string {
  return v.replace(PATTERN, (match, ...rest) => {
    const g = rest[rest.length - 1] as Record<string, string | undefined>;
    if (g.keep !== undefined) return match;
    if (g.email !== undefined) return maskEmail(match);
    if (g.cnpj !== undefined) return maskCnpj(match);
    if (g.cpf !== undefined) return /^\d+$/.test(match) ? maskBare11(match) : maskCpf(match);
    // 10 dígitos soltos sem +55 é id ou timestamp, não telefone.
    if (/^\d{10}$/.test(match)) return match;
    return maskPhone(match);
  });
}

function maskDocument(v: string): string {
  const d = digits(v);
  if (d.length === 11) return maskCpf(v);
  if (d.length === 14) return maskCnpj(v);
  return d.length > 0 ? `${'*'.repeat(Math.max(d.length - 2, 0))}${d.slice(-2)}` : maskText(v);
}

/** Data de nascimento: fica só o ano. Lido do texto (não via Date) para fuso não mudar o ano. */
function maskBirthDate(v: string): string {
  const year = /^(\d{4})-\d{2}-\d{2}/.exec(v.trim())?.[1] ?? /^\d{2}\/\d{2}\/(\d{4})$/.exec(v.trim())?.[1];
  return `**/**/${year ?? '****'}`;
}

/** Camada 1: por nome de campo. Acrescente os campos pessoais do seu domínio. */
export const FIELD_MASKS: Record<string, (v: string) => string> = {
  cpf: maskCpf,
  cnpj: maskCnpj,
  document: maskDocument,
  phone: (v) => (digits(v).length >= 8 ? maskPhone(v) : maskText(v)),
  email: (v) => (v.includes('@') ? maskEmail(v) : maskText(v)),
  birthDate: maskBirthDate,
};

/** Mascara qualquer estrutura. Número, booleano e null nunca mudam. */
export function maskDeep<T>(value: T): T {
  if (typeof value === 'string') return maskText(value) as T;
  if (Array.isArray(value)) return value.map((item) => maskDeep(item)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => {
        const byKey = typeof v === 'string' && Object.hasOwn(FIELD_MASKS, k) ? FIELD_MASKS[k] : undefined;
        return [k, byKey ? byKey(v as string) : maskDeep(v)];
      }),
    ) as T;
  }
  return value;
}
