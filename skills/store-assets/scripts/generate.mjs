#!/usr/bin/env node
// Gera os assets do app e das lojas a partir do SVG da marca e do próprio app rodando na web.
// Uso: node scripts/store-assets/generate.mjs [--icons-only] [--skip-build]
//   --icons-only  refaz só ícones/splash (app, lojas e AppIcon.appiconset), sem export nem navegador,
//                 mantendo capturas e feature graphic no manifest. É o que rodar quando o ícone muda.
//   --skip-build  reaproveita o export web já feito.
//
// Como funciona: exporta o app para a web (react-native-web) em modo mock + demonstração (DEMO_ENV:
// dados de exemplo, sem backend), serve o export num servidor local, navega com o Playwright num
// telefone de 393×852 pt a 3x com relógio congelado, e compõe cada captura numa moldura HTML no tamanho
// exato de cada loja. O sharp tira o alfa de tudo que vai para a loja. No fim: manifest.json + validação.
// Rode fora do Docker (precisa do Chromium do Playwright: `pnpm exec playwright install chromium`, 1x).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { BRAND, CLOCK, DEMO_ENV, FEATURE_GRAPHIC, OUT, PHONE, SCREENS, SIZES, captureScreens } from './config.mjs';
import { writeAppAssets, writeIosAppIconSet, writeOpaquePng, writeStoreIcons } from './icons.mjs';
import { featureGraphicHtml, frameHtml } from './templates.mjs';
import { validate } from './validate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../../..'); // apps/mobile/scripts/store-assets → raiz do monorepo
const abs = (p) => path.resolve(root, p);
const args = process.argv.slice(2);
const outDir = abs(OUT.storeAssets);
const distDir = abs(OUT.webExport);
const brand = { ...BRAND, symbolSvg: abs(BRAND.symbolSvg) };
const log = (...m) => console.log('[store-assets]', ...m);

function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(' ')} saiu com ${r.status}`);
}

function buildWeb() {
  log('exportando o app para a web em modo demonstração');
  // --clear: o Metro guarda EXPO_PUBLIC_* já embutidos; sem isso o export pode sair com a API de outro build.
  run('pnpm', ['exec', 'expo', 'export', '--platform', 'web', '--output-dir', distDir, '--clear'], {
    cwd: abs('apps/mobile'),
    env: { ...process.env, ...DEMO_ENV, EXPO_NO_DOTENV: '1' },
  });
}

/** Servidor estático do export com fallback para index.html (rotas no cliente). */
function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
  const server = http.createServer((req, res) => {
    let file = path.join(dir, decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

const dataUrl = (buf, mime) => `data:${mime};base64,${Buffer.from(buf).toString('base64')}`;

async function render(browser, html, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ type: 'png' });
  await page.close();
  return png;
}

async function icons() {
  await writeAppAssets(brand, abs(OUT.appAssets));
  log('assets do app em', OUT.appAssets);
  return [...(await writeStoreIcons(brand, outDir)), ...(await writeIosAppIconSet(brand, outDir))];
}

function writeManifest(items, sizes) {
  const manifest = { generatedAt: new Date().toISOString(), sizes, items: items.map(({ channels, hasAlpha, ...it }) => it) };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  log(`${items.length} arquivos em ${OUT.storeAssets}`);
}

async function main() {
  if (args.includes('--icons-only')) {
    const previous = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'));
    const fresh = await icons();
    const replaced = new Set(fresh.map((it) => it.file));
    writeManifest([...previous.items.filter((it) => it.group !== 'ios-icons' && !replaced.has(it.file)), ...fresh], previous.sizes);
    return validate(outDir, abs(OUT.appAssets));
  }
  if (!args.includes('--skip-build') || !fs.existsSync(path.join(distDir, 'index.html'))) buildWeb();
  const { server, url } = await serve(distDir);
  const browser = await chromium.launch();
  const items = [];
  try {
    const shots = {};
    await captureScreens({
      url,
      newPhone: async () => {
        const ctx = await browser.newContext({
          viewport: { width: PHONE.width, height: PHONE.height - PHONE.statusBar },
          deviceScaleFactor: PHONE.scale,
          isMobile: true,
          hasTouch: true,
          colorScheme: PHONE.colorScheme,
          locale: CLOCK.locale,
          timezoneId: CLOCK.timezone,
        });
        const page = await ctx.newPage();
        await page.clock.install({ time: new Date(CLOCK.now) });
        return { ctx, page };
      },
      snap: async (page, key) => {
        await page.waitForTimeout(900); // animações de entrada terminam
        shots[key] = await page.screenshot({ type: 'png' });
        log('capturada', key);
      },
    });
    const missing = SCREENS.filter((s) => !shots[s.key]).map((s) => s.key);
    if (missing.length) throw new Error(`captureScreens não capturou: ${missing.join(', ')}`);

    const assets = {
      fontBody: dataUrl(fs.readFileSync(abs(BRAND.frame.fontBody.file)), 'font/woff2'),
      fontTitle: dataUrl(fs.readFileSync(abs(BRAND.frame.fontTitle.file)), 'font/woff2'),
      logo: dataUrl(fs.readFileSync(abs(BRAND.logoSvg)), 'image/svg+xml'),
    };
    fs.rmSync(outDir, { recursive: true, force: true });
    for (const size of SIZES) {
      for (const [i, screen] of SCREENS.entries()) {
        const html = frameHtml({ frame: BRAND.frame, assets, size, screen, shot: dataUrl(shots[screen.key], 'image/png'), phone: PHONE });
        const file = `screenshots/${size.key}/${String(i + 1).padStart(2, '0')}-${screen.slug}.png`;
        const info = await writeOpaquePng(await render(browser, html, size.width, size.height), path.join(outDir, file), BRAND.frame.background);
        items.push({ file, group: size.key, label: `${i + 1}. ${screen.label}`, expected: [size.width, size.height], ...info });
      }
    }
    const fg = await render(browser, featureGraphicHtml({ frame: BRAND.frame, assets, feature: FEATURE_GRAPHIC, shot: dataUrl(shots[FEATURE_GRAPHIC.screen], 'image/png'), phone: PHONE }), 1024, 500);
    const fgFile = 'covers/play-feature-graphic-1024x500.png';
    items.push({ file: fgFile, group: 'covers', label: 'Feature graphic do Google Play', expected: [1024, 500], ...(await writeOpaquePng(fg, path.join(outDir, fgFile), BRAND.frame.background)) });
    items.push(...(await icons()));
    writeManifest(items, SIZES.map(({ key, label, width, height, store }) => ({ key, label, width, height, store })));
  } finally {
    await browser.close();
    server.close();
  }
  await validate(outDir, abs(OUT.appAssets));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
