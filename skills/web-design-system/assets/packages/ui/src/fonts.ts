import localFont from 'next/font/local';

/**
 * Fontes da marca servidas pelo próprio app (next/font/local): nenhuma requisição a terceiro em
 * runtime e nenhuma dependência de rede no `next build`. `next/font/google` baixa a fonte no build
 * e quebra o build em Docker/CI quando a rede ou o Google falham.
 *
 * Os woff2 ficam em packages/ui/assets/fonts/ (subconjunto latino, eixo de peso variável). Gere
 * com fonttools a partir do TTF de licença aberta (OFL):
 *   pyftsubset Fonte[wght].ttf --unicodes="U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215" \
 *     --flavor=woff2 --layout-features='*' --output-file=assets/fonts/body-latin-wght.woff2
 *
 * Cada app põe `fontClassName` no <html>; o theme.css lê `--font-face-body` e `--font-face-heading`.
 */
export const bodyFont = localFont({
  src: '../assets/fonts/body-latin-wght.woff2',
  weight: '400 700',
  variable: '--font-face-body',
  display: 'swap',
});

export const headingFont = localFont({
  src: '../assets/fonts/heading-latin-wght.woff2',
  weight: '500 700',
  variable: '--font-face-heading',
  display: 'swap',
});

export const fontClassName = `${bodyFont.variable} ${headingFont.variable}`;
