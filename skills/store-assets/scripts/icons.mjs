// Ícones e splash do app e das lojas, todos rasterizados do MESMO SVG do símbolo da marca.
// Cada tamanho sai direto do vetor (nunca reduzindo um PNG grande). Ícone de iOS/lojas: PNG RGB sRGB
// opaco (a Apple recusa alfa). Camadas do adaptativo do Android e splash: com alfa (é o que o sistema espera).
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const TRANSPARENT = { r: 0, g: 0, b: 0, alpha: 0 };

/** O símbolo num quadrado `size`×`size` transparente, ocupando `scale` do lado, centralizado. */
export async function symbolLayer(svgFile, size, scale) {
  const inner = Math.round(size * scale);
  const symbol = await sharp(fs.readFileSync(svgFile), { density: 1200 })
    .resize(inner, inner, { fit: 'contain', background: TRANSPARENT })
    .png()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: TRANSPARENT } })
    .composite([{ input: symbol, gravity: 'center' }])
    .png()
    .toBuffer();
}

/** Grava PNG RGB sRGB SEM alfa (achatado em `background`) e devolve as medidas para o manifest. */
export async function writeOpaquePng(buf, file, background) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await sharp(buf)
    .flatten({ background })
    .removeAlpha()
    .toColorspace('srgb')
    .withIccProfile('srgb')
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toFile(file);
  return describe(file);
}

export async function describe(file) {
  const meta = await sharp(file).metadata();
  return { width: meta.width, height: meta.height, channels: meta.channels, hasAlpha: meta.hasAlpha, bytes: fs.statSync(file).size };
}

/** Ícone quadrado, opaco, `px`×`px`: fundo da marca + símbolo. */
export async function writeIcon(brand, px, file) {
  const layer = await symbolLayer(brand.symbolSvg, px, brand.iconSymbolScale);
  const bg = await sharp({ create: { width: px, height: px, channels: 4, background: brand.iconBackground } })
    .composite([{ input: layer }])
    .png()
    .toBuffer();
  return writeOpaquePng(bg, file, brand.iconBackground);
}

/**
 * Assets do app com nomes FIXOS (o app.json aponta para eles):
 *   icon.png                        1024, opaco (iOS e fallback)
 *   android-icon-foreground.png     1024, símbolo dentro da zona segura, fundo transparente
 *   android-icon-background.png     1024, cor sólida da marca
 *   android-icon-monochrome.png     1024, símbolo numa cor só (ícones temáticos do Android 13+)
 *   splash-icon.png                 1024, símbolo transparente (a cor de fundo vem do app.json)
 *   favicon.png                     48 (web)
 */
export async function writeAppAssets(brand, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = (name) => path.join(dir, name);
  await writeIcon(brand, 1024, out('icon.png'));

  const fg = await symbolLayer(brand.symbolSvg, 1024, brand.adaptiveSymbolScale);
  fs.writeFileSync(out('android-icon-foreground.png'), fg);

  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: brand.iconBackground } })
    .png()
    .toFile(out('android-icon-background.png'));

  // Monocromático: só o alfa do símbolo importa; preenchido com uma cor sólida.
  const alpha = await sharp(fg).ensureAlpha().extractChannel('alpha').raw().toBuffer();
  await sharp({ create: { width: 1024, height: 1024, channels: 3, background: brand.monochromeColor } })
    .joinChannel(alpha, { raw: { width: 1024, height: 1024, channels: 1 } })
    .png()
    .toFile(out('android-icon-monochrome.png'));

  fs.writeFileSync(out('splash-icon.png'), await symbolLayer(brand.symbolSvg, 1024, 1));
  await writeIcon(brand, 48, out('favicon.png'));
}

/** AppIcon.appiconset completo (iPhone + iPad + marketing) com Contents.json, pronto para o Xcode. */
export const IOS_ICONS = [
  { pt: 20, scales: [1, 2, 3], idioms: { iphone: [2, 3], ipad: [1, 2] }, use: 'Notificações' },
  { pt: 29, scales: [1, 2, 3], idioms: { iphone: [2, 3], ipad: [1, 2] }, use: 'Ajustes' },
  { pt: 40, scales: [1, 2, 3], idioms: { iphone: [2, 3], ipad: [1, 2] }, use: 'Spotlight' },
  { pt: 60, scales: [2, 3], idioms: { iphone: [2, 3] }, use: 'App no iPhone' },
  { pt: 76, scales: [1, 2], idioms: { ipad: [1, 2] }, use: 'App no iPad' },
  { pt: 83.5, scales: [2], idioms: { ipad: [2] }, use: 'App no iPad Pro' },
  { pt: 1024, scales: [1], idioms: { 'ios-marketing': [1] }, use: 'App Store (marketing)' },
];
export const APPICONSET_DIR = 'ios/AppIcon.appiconset';
const iosFileName = (pt, scale) => (pt === 1024 ? 'icon-1024.png' : `icon-${pt}@${scale}x.png`);

export async function writeIosAppIconSet(brand, outDir) {
  const dir = path.join(outDir, APPICONSET_DIR);
  fs.rmSync(dir, { recursive: true, force: true });
  const items = [];
  for (const { pt, scales, use } of IOS_ICONS) {
    for (const scale of scales) {
      const filename = iosFileName(pt, scale);
      const px = Math.round(pt * scale);
      const info = await writeIcon(brand, px, path.join(dir, filename));
      items.push({ file: `${APPICONSET_DIR}/${filename}`, group: 'ios-icons', label: `${pt} pt @${scale}x · ${use}`, expected: [px, px], ...info });
    }
  }
  const images = [];
  for (const idiom of ['iphone', 'ipad', 'ios-marketing']) {
    for (const { pt, idioms } of IOS_ICONS) {
      for (const scale of idioms[idiom] ?? []) images.push({ filename: iosFileName(pt, scale), idiom, scale: `${scale}x`, size: `${pt}x${pt}` });
    }
  }
  fs.writeFileSync(path.join(dir, 'Contents.json'), `${JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2)}\n`);
  return items;
}

/** Ícones das lojas: App Store 1024 (sem alfa) e Google Play 512. */
export async function writeStoreIcons(brand, outDir) {
  const items = [];
  for (const [file, px, label] of [
    ['covers/app-store-icon-1024.png', 1024, 'Ícone da App Store (1024×1024, sem alfa)'],
    ['covers/play-icon-512.png', 512, 'Ícone do Google Play (512×512)'],
  ]) {
    items.push({ file, group: 'covers', label, expected: [px, px], ...(await writeIcon(brand, px, path.join(outDir, file))) });
  }
  return items;
}
