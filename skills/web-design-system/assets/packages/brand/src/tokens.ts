/**
 * Fonte única da marca. Tudo o que tem cor, fonte ou raio nasce aqui:
 * - `theme.css` (web, Tailwind v4) é GERADO a partir deste arquivo (`pnpm --filter @repo/brand gen:css`);
 * - `tailwind.preset.ts` (mobile, NativeWind) e `themeVars()` leem daqui;
 * - `contrast.ts` confere os pares AA com estes valores.
 *
 * Troque os valores pela paleta da marca (docs/brand.md). Os nomes são semânticos: a tela pede
 * "texto secundário", nunca "cinza 500". Cor nova entra aqui, nos DOIS esquemas, e em mais nenhum lugar.
 */

export type Scheme = 'light' | 'dark';

/** Tokens semânticos. Chave em camelCase; vira `--app-<kebab>` no CSS e `app-<kebab>` no NativeWind. */
export interface SchemeColors {
  /** fundo da página */
  bg: string;
  /** cards, painéis, inputs */
  surface: string;
  /** menus, modais, popovers */
  surfaceRaised: string;
  /** área discreta: hover de item, faixa de tabela, fundo de código */
  subtle: string;
  /** divisórias e bordas padrão (filete) */
  border: string;
  /** borda de input e botão secundário (3:1 com a superfície, WCAG 1.4.11) */
  borderStrong: string;
  text: string;
  textMuted: string;
  /** texto sobre a cor oposta ao tema */
  textInverse: string;
  /** preenchimento do botão primário: a única cor de destaque, só em ação */
  primary: string;
  primaryHover: string;
  /** texto e ícone sobre `primary` */
  onPrimary: string;
  /** a cor da marca usada como texto (links, ícone ativo) */
  primaryInk: string;
  /** fundo suave de item selecionado */
  primarySoft: string;
  /** anel de foco */
  focus: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  /** vermelho: só erro e ação destrutiva */
  danger: string;
  dangerSoft: string;
  onDanger: string;
  info: string;
  infoSoft: string;
}

export const colors: Record<Scheme, SchemeColors> = {
  light: {
    bg: '#F6F7F9',
    surface: '#FFFFFF',
    surfaceRaised: '#FFFFFF',
    subtle: '#EEF0F3',
    border: '#E1E4E8',
    borderStrong: '#878F99',
    text: '#101418',
    textMuted: '#58626D',
    textInverse: '#F3F5F7',
    primary: '#2F5BD3',
    primaryHover: '#244AB5',
    onPrimary: '#FFFFFF',
    primaryInk: '#2449B0',
    primarySoft: '#E8EEFC',
    focus: '#2F5BD3',
    success: '#17703F',
    successSoft: '#E1F4E8',
    warning: '#8A5A00',
    warningSoft: '#FFF1D6',
    danger: '#C62828',
    dangerSoft: '#FDE4E4',
    onDanger: '#FFFFFF',
    info: '#0B6E80',
    infoSoft: '#DDF4F8',
  },
  dark: {
    bg: '#0D1014',
    surface: '#151A20',
    surfaceRaised: '#1C232B',
    subtle: '#222A33',
    border: '#29313B',
    borderStrong: '#66717D',
    text: '#EEF1F4',
    textMuted: '#9BA6B2',
    textInverse: '#0D1014',
    primary: '#7EA2FF',
    primaryHover: '#9AB6FF',
    onPrimary: '#0D1014',
    primaryInk: '#9AB6FF',
    primarySoft: '#1A2540',
    focus: '#7EA2FF',
    success: '#3ECF8E',
    successSoft: '#10291D',
    warning: '#FFB020',
    warningSoft: '#2E2210',
    danger: '#FF6B6B',
    dangerSoft: '#361518',
    onDanger: '#0D1014',
    info: '#46D2EE',
    infoSoft: '#0E2A33',
  },
};

/**
 * Tema de quem ainda não escolheu nada: escuro. É o padrão do produto (painel, admin, m. e mobile
 * nascem escuros); quem prefere claro, ou seguir o sistema, escolhe no menu de perfil. Vai para o
 * `:root` do theme.css, então HTML sem cookie e sem `data-theme` já sai neste esquema.
 */
export const defaultScheme: Scheme = 'dark';

/**
 * Famílias. No web a fonte vem de `next/font/local` (`@repo/ui/fonts`), que publica as variáveis
 * `--font-face-body` e `--font-face-heading`; o nome aqui é o do mobile (expo-font) e o fallback.
 */
export const fonts = {
  body: { family: 'Brand Sans', cssVar: '--font-face-body', fallback: ['system-ui', 'sans-serif'] },
  heading: { family: 'Brand Display', cssVar: '--font-face-heading', fallback: ['system-ui', 'sans-serif'] },
  mono: { family: 'ui-monospace', cssVar: null, fallback: ['SFMono-Regular', 'Menlo', 'Consolas', 'monospace'] },
} as const;

/** Raios em px. Poucos e com papel: a interface fica coerente sem ninguém escolher número. */
export const radii = { sm: 4, md: 6, lg: 8, xl: 12 } as const;

/** Escala de espaçamento é a do Tailwind (base 4). Alvo de toque mínimo: */
export const touchTarget = 44;

export const toKebab = (key: string) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
