#!/usr/bin/env node
// Valida os assets gerados: tamanho EXATO, sem canal alfa no que vai para a loja, quantidade de capturas,
// e os arquivos de nome fixo do app. Roda no fim do generate.mjs e sozinho (CI ou antes do store-sync):
//   node scripts/store-assets/validate.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/** Arquivos do app (nome fixo → [largura, altura, alfa permitido]). */
const APP_FILES = {
  'icon.png': [1024, 1024, false],
  'android-icon-foreground.png': [1024, 1024, true],
  'android-icon-background.png': [1024, 1024, false],
  'android-icon-monochrome.png': [1024, 1024, true],
  'splash-icon.png': [1024, 1024, true],
  'favicon.png': [48, 48, false],
};

/** Lança com a lista de problemas; não devolve nada quando está tudo certo. */
export async function validate(storeDir, appAssetsDir) {
  const errors = [];
  const manifest = JSON.parse(fs.readFileSync(path.join(storeDir, 'manifest.json'), 'utf8'));
  for (const it of manifest.items) {
    const file = path.join(storeDir, it.file);
    if (!fs.existsSync(file)) {
      errors.push(`${it.file}: não existe`);
      continue;
    }
    const meta = await sharp(file).metadata();
    const [w, h] = it.expected ?? [it.width, it.height];
    if (meta.width !== w || meta.height !== h) errors.push(`${it.file}: ${meta.width}×${meta.height}, esperado ${w}×${h}`);
    if (meta.hasAlpha || meta.channels !== 3) errors.push(`${it.file}: tem canal alfa (a loja recusa)`);
  }
  for (const size of manifest.sizes) {
    const n = manifest.items.filter((it) => it.group === size.key).length;
    if (n < 2 || n > 10) errors.push(`${size.key}: ${n} capturas (use de 2 a 10; o padrão é 5)`);
  }
  if (appAssetsDir) {
    for (const [name, [w, h, alphaOk]] of Object.entries(APP_FILES)) {
      const file = path.join(appAssetsDir, name);
      if (!fs.existsSync(file)) {
        errors.push(`app: ${name} não existe`);
        continue;
      }
      const meta = await sharp(file).metadata();
      if (meta.width !== w || meta.height !== h) errors.push(`app: ${name} ${meta.width}×${meta.height}, esperado ${w}×${h}`);
      if (!alphaOk && meta.hasAlpha) errors.push(`app: ${name} tem canal alfa`);
    }
  }
  if (errors.length) throw new Error(`assets inválidos:\n  ${errors.join('\n  ')}`);
  console.log(`[store-assets] ${manifest.items.length} arquivos válidos`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { OUT } = await import('./config.mjs');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
  validate(path.resolve(root, OUT.storeAssets), path.resolve(root, OUT.appAssets)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
