import { colors, type Scheme, type SchemeColors } from './tokens';

/** Luminância relativa (WCAG 2.x) de um hex #RRGGBB. */
function luminance(hex: string): number {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(n.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** Razão de contraste entre duas cores, de 1 a 21. */
export function contrast(fg: string, bg: string): number {
  const [a, b] = [luminance(fg), luminance(bg)].sort((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

type Key = keyof SchemeColors;

/**
 * Pares que a interface usa de verdade. Texto pede 4,5:1; não-texto (borda de input, anel de foco,
 * ícone sozinho) pede 3:1. Par novo na interface = linha nova aqui.
 */
export const pairs: { use: string; fg: Key; bg: Key; min: 4.5 | 3 }[] = [
  { use: 'Texto sobre fundo', fg: 'text', bg: 'bg', min: 4.5 },
  { use: 'Texto sobre superfície', fg: 'text', bg: 'surface', min: 4.5 },
  { use: 'Texto sobre superfície elevada', fg: 'text', bg: 'surfaceRaised', min: 4.5 },
  { use: 'Texto secundário sobre fundo', fg: 'textMuted', bg: 'bg', min: 4.5 },
  { use: 'Texto secundário sobre superfície', fg: 'textMuted', bg: 'surface', min: 4.5 },
  { use: 'Texto secundário sobre subtle', fg: 'textMuted', bg: 'subtle', min: 4.5 },
  { use: 'Texto do botão primário', fg: 'onPrimary', bg: 'primary', min: 4.5 },
  { use: 'Texto do botão primário (hover)', fg: 'onPrimary', bg: 'primaryHover', min: 4.5 },
  { use: 'Link sobre fundo', fg: 'primaryInk', bg: 'bg', min: 4.5 },
  { use: 'Link sobre superfície', fg: 'primaryInk', bg: 'surface', min: 4.5 },
  { use: 'Texto da marca sobre primary-soft', fg: 'primaryInk', bg: 'primarySoft', min: 4.5 },
  { use: 'Sucesso sobre superfície', fg: 'success', bg: 'surface', min: 4.5 },
  { use: 'Sucesso sobre success-soft', fg: 'success', bg: 'successSoft', min: 4.5 },
  { use: 'Alerta sobre superfície', fg: 'warning', bg: 'surface', min: 4.5 },
  { use: 'Alerta sobre warning-soft', fg: 'warning', bg: 'warningSoft', min: 4.5 },
  { use: 'Erro sobre superfície', fg: 'danger', bg: 'surface', min: 4.5 },
  { use: 'Erro sobre danger-soft', fg: 'danger', bg: 'dangerSoft', min: 4.5 },
  { use: 'Texto do botão destrutivo', fg: 'onDanger', bg: 'danger', min: 4.5 },
  { use: 'Info sobre superfície', fg: 'info', bg: 'surface', min: 4.5 },
  { use: 'Info sobre info-soft', fg: 'info', bg: 'infoSoft', min: 4.5 },
  { use: 'Borda de input sobre superfície (não-texto)', fg: 'borderStrong', bg: 'surface', min: 3 },
  { use: 'Anel de foco sobre fundo (não-texto)', fg: 'focus', bg: 'bg', min: 3 },
  { use: 'Anel de foco sobre superfície (não-texto)', fg: 'focus', bg: 'surface', min: 3 },
];

export interface ContrastRow {
  use: string;
  scheme: Scheme;
  fg: string;
  bg: string;
  ratio: number;
  min: number;
  ok: boolean;
}

export function contrastTable(): ContrastRow[] {
  return (['light', 'dark'] as const).flatMap((scheme) =>
    pairs.map(({ use, fg, bg, min }) => {
      const ratio = contrast(colors[scheme][fg], colors[scheme][bg]);
      return { use, scheme, fg: colors[scheme][fg], bg: colors[scheme][bg], ratio, min, ok: ratio >= min };
    }),
  );
}

/** Tabela em Markdown para colar na seção de contraste do docs/brand.md. */
export function contrastMarkdown(): string {
  const head = '| Uso | Tema | Cores | Contraste | AA |\n|---|---|---|---|---|';
  const rows = contrastTable().map(
    (r) =>
      `| ${r.use} | ${r.scheme === 'light' ? 'claro' : 'escuro'} | \`${r.fg}\` sobre \`${r.bg}\` | ${r.ratio.toFixed(1)}:1 | ${r.ok ? 'ok' : 'FALHA'} (mín. ${r.min}) |`,
  );
  return [head, ...rows].join('\n');
}
