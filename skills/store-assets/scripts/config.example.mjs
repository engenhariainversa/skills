// Configuração dos assets do app e das lojas. Copie para apps/mobile/scripts/store-assets/config.mjs
// (junto com icons.mjs, templates.mjs, generate.mjs e validate.mjs) e preencha.
// Caminhos relativos à raiz do monorepo.

export const BRAND = {
  /** Símbolo da marca (só o desenho, fundo transparente, viewBox quadrado). Fonte única de todo ícone. */
  symbolSvg: 'packages/brand/assets/symbol.svg',
  /** Logo horizontal para a moldura das capturas (SVG, cor para fundo escuro). */
  logoSvg: 'packages/brand/assets/logo-on-dark.svg',
  /** Fundo do ícone (iOS, lojas, camada de fundo do adaptativo). Também é a cor com que o alfa é achatado. */
  iconBackground: '#0B0F14',
  /** Fração do lado ocupada pelo símbolo no ícone cheio (iOS/lojas). */
  iconSymbolScale: 0.62,
  /** Fração no primeiro plano do adaptativo: o Android corta até 1/3 da borda; caber no círculo de 66%. */
  adaptiveSymbolScale: 0.5,
  /** Cor do ícone monocromático (Android 13+ "ícones temáticos"): o sistema só usa o alfa. */
  monochromeColor: '#FFFFFF',
  /** Fundo da splash nativa (mesmo valor de expo-splash-screen.backgroundColor no app.json). */
  splashBackground: '#0B0F14',
  /** Cores e fontes da moldura (fontes locais woff2: nada de baixar da rede no meio da geração). */
  frame: {
    background: '#0B0F14',
    text: '#F2F5F7',
    muted: '#9AA7B4',
    accent: '#C8F135',
    phone: '#1C2430',
    phoneEdge: '#3A4654',
    fontBody: { family: 'Body', file: 'packages/brand/assets/fonts/body.woff2', weight: '400 600' },
    fontTitle: { family: 'Title', file: 'packages/brand/assets/fonts/title.woff2', weight: '500 700' },
  },
};

/** Onde cada coisa vai. Os arquivos do app têm nomes FIXOS (o app.json aponta para eles). */
export const OUT = {
  /** Assets do app (app.json): icon.png, android-icon-*.png, splash-icon.png, favicon.png. */
  appAssets: 'apps/mobile/assets',
  /** Assets das lojas, servidos pela página do admin e lidos pelo store-sync. */
  storeAssets: 'apps/<admin>/public/store-assets',
  /** Export web do app em modo demo (fora do git). */
  webExport: 'apps/mobile/dist-store',
};

/**
 * Tamanhos exigidos. Android em 1080×1920: a Play recusa captura cujo lado maior passe de 2× o menor
 * (1080×2400 passa disso).
 */
export const SIZES = [
  { key: 'iphone-6.9', label: 'iPhone 6,9"', width: 1320, height: 2868, store: 'App Store' },
  { key: 'iphone-6.5', label: 'iPhone 6,5"', width: 1284, height: 2778, store: 'App Store' },
  { key: 'android', label: 'Android (telefone)', width: 1080, height: 1920, store: 'Google Play' },
];

/** As 5 telas, na ordem da loja. `title` aceita um trecho entre *asteriscos*, que sai na cor de destaque. */
export const SCREENS = [
  { key: 'home', slug: 'inicio', label: 'Início', title: '<Frase curta com *destaque*>', subtitle: '<Uma linha de apoio.>' },
  { key: 'detail', slug: 'detalhe', label: 'Detalhe', title: '<...>', subtitle: '<...>' },
  { key: 'action', slug: 'acao', label: 'Ação principal', title: '<...>', subtitle: '<...>' },
  { key: 'history', slug: 'historico', label: 'Histórico', title: '<...>', subtitle: '<...>' },
  { key: 'profile', slug: 'perfil', label: 'Perfil', title: '<...>', subtitle: '<...>' },
];

export const FEATURE_GRAPHIC = {
  title: '<Frase da marca com *destaque*>',
  subtitle: '<O que o app faz, em uma linha.>',
  /** Qual captura aparece no telefone do feature graphic. */
  screen: 'home',
};

/** Data/hora congeladas no navegador (capturas reproduzíveis: "há 2 min" não muda entre gerações). */
export const CLOCK = { now: '2026-01-14T09:41:00-03:00', timezone: 'America/Sao_Paulo', locale: 'pt-BR' };

/** Telefone das capturas em pt CSS, a 3x; a barra de status é desenhada pela moldura. */
export const PHONE = { width: 393, height: 852, statusBar: 54, scale: 3, colorScheme: 'dark' };

/** Env do export web: app inteiro contra o mock em memória, com dados de demonstração. */
export const DEMO_ENV = { EXPO_PUBLIC_API_MODE: 'mock', EXPO_PUBLIC_DEMO: '1' };

/**
 * Navega pelo app (export web servido em `url`) e chama `snap(key)` em cada tela de SCREENS.
 * `newPhone()` abre um contexto de telefone com relógio congelado. Use seletores acessíveis
 * (getByRole/getByLabel), os mesmos dos testes.
 */
export async function captureScreens({ url, newPhone, snap }) {
  const { ctx, page } = await newPhone();
  await page.goto(`${url}/`);
  await page.getByRole('button', { name: '<Entrar com a conta de demonstração>' }).click();
  await page.getByText('<texto que só existe na home>').waitFor();
  await snap(page, 'home');
  // ... navegue até cada tela, espere um elemento que prove que carregou e chame snap(page, '<key>').
  await ctx.close();
}
