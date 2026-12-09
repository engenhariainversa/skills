#!/usr/bin/env node
// store-sync: aplica a ficha versionada (apps/mobile/store/) na App Store Connect e no Google Play pelas
// APIs, sem fastlane. Mostra o diff e aplica só o que mudou; NUNCA envia para revisão.
// Uso: node scripts/store-sync/index.mjs --platform ios|android [--dry-run]
//
// Credenciais fora do git (RELEASE_CREDENTIALS_DIR, padrão ~/.config/<slug>):
//   iOS      release.env (ASC_KEY_ID, ASC_ISSUER_ID, [ASC_KEY_PATH]), a mesma API key do release.mjs
//   Revisor  review.env (REVIEW_CONTACT_*, REVIEW_DEMO_USER, REVIEW_DEMO_PASSWORD)
//   Android  play-service-account.json (GOOGLE_PLAY_SERVICE_ACCOUNT_JSON troca o caminho)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAscClient, planIos, readIosState } from './apple.mjs';
import { applyPlan, formatPlan, loadListing, MOBILE_DIR, readEnvFile, validateListing } from './common.mjs';
import { createPlayClient, planAndroid, readAndroidState, serviceAccountToken } from './play.mjs';

const REVIEW_KEYS = ['REVIEW_CONTACT_FIRST_NAME', 'REVIEW_CONTACT_LAST_NAME', 'REVIEW_CONTACT_PHONE', 'REVIEW_CONTACT_EMAIL', 'REVIEW_DEMO_USER', 'REVIEW_DEMO_PASSWORD'];
const warn = (m) => console.warn(`! ${m}`);

function credDir() {
  const { expo } = JSON.parse(fs.readFileSync(path.join(MOBILE_DIR, 'app.json'), 'utf8'));
  return path.resolve(process.env.RELEASE_CREDENTIALS_DIR || path.join(os.homedir(), '.config', expo.slug));
}

async function runIos(dryRun, listing) {
  const dir = credDir();
  const env = readEnvFile(path.join(dir, 'release.env'), ['ASC_KEY_ID', 'ASC_ISSUER_ID', 'ASC_KEY_PATH']);
  if (!env.ASC_KEY_ID || !env.ASC_ISSUER_ID) throw new Error('faltam ASC_KEY_ID/ASC_ISSUER_ID (release.env)');
  const keyPath = env.ASC_KEY_PATH ?? path.join(dir, `AuthKey_${env.ASC_KEY_ID}.p8`);
  if (!fs.existsSync(keyPath)) throw new Error('chave .p8 do App Store Connect não encontrada');
  const client = createAscClient({ keyId: env.ASC_KEY_ID, issuerId: env.ASC_ISSUER_ID, keyPath });
  const review = readEnvFile(path.join(dir, 'review.env'), REVIEW_KEYS);
  const state = await readIosState(client, {
    bundleId: listing.config.ios.bundleId,
    locale: listing.config.locale,
    screenshotTypes: Object.keys(listing.config.ios.screenshots ?? {}),
  });
  const steps = planIos(client, state, listing, { review, warn });
  console.log(formatPlan(steps));
  if (dryRun || !steps.length) return;
  await applyPlan(steps);
  console.log('Pronto. Nada foi enviado para revisão.');
}

async function runAndroid(dryRun, listing) {
  const saPath = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON ?? path.join(credDir(), 'play-service-account.json');
  if (!fs.existsSync(saPath)) {
    if (!dryRun) throw new Error(`conta de serviço do Play não encontrada em ${saPath}`);
    warn('sem conta de serviço: plano contra uma loja vazia (tudo aparece como novo)');
    console.log(formatPlan(planAndroid(null, null, null, listing)));
    return;
  }
  const sa = JSON.parse(fs.readFileSync(saPath, 'utf8'));
  const play = createPlayClient(await serviceAccountToken(sa), listing.config.android.packageName);
  const { id: editId } = await play.insertEdit();
  try {
    const state = await readAndroidState(play, editId, listing);
    const steps = planAndroid(play, editId, state, listing);
    console.log(formatPlan(steps));
    if (dryRun || !steps.length) return void (await play.deleteEdit(editId));
    await applyPlan(steps);
    await play.commitEdit(editId);
    console.log('Pronto. Mudanças gravadas sem envio para revisão (changesNotSentForReview).');
  } catch (err) {
    await play.deleteEdit(editId).catch(() => {});
    throw err;
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const platform = argv.includes('--platform') ? argv[argv.indexOf('--platform') + 1] : undefined;
  if (!['ios', 'android'].includes(platform)) throw new Error('use --platform ios|android [--dry-run]');
  const dryRun = argv.includes('--dry-run');
  const listing = loadListing();
  const errors = validateListing(listing);
  if (errors.length) throw new Error(`ficha inválida:\n  ${errors.join('\n  ')}`);
  if (dryRun) console.log('--dry-run: só leitura, nada será gravado.\n');
  if (platform === 'ios') await runIos(dryRun, listing);
  else await runAndroid(dryRun, listing);
}

main().catch((err) => {
  console.error(`store-sync: ${err.message}`);
  process.exit(1);
});
