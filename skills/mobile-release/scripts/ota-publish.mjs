// Publica o JS atual como update OTA (iOS e Android) num canal, com o MESMO env do build nativo
// daquele perfil (scripts/profiles.mjs), para o bundle nunca pegar um .env local.
// Uso: node scripts/ota-publish.mjs <staging|production> [-m "mensagem"] [--rollout-percentage N]
//
// Regras (references/ota-self-hosted.md):
// - worktree limpa: cada update corresponde a um commit;
// - production só sai de um commit com tag vX.Y.Z (hotfix: branch sobre a tag, corrige, nova tag de patch);
// - só JS vai por OTA. Mudou algo nativo, o fingerprint muda e o update simplesmente não chega aos builds
//   antigos: gere build de loja;
// - uma máquina fixa publica (a mesma que builda): o fingerprint calculado aqui tem de bater com o do build.
//
// Publicação: por padrão `eoas publish` (CLI do expo-open-ota, servidor open source compatível com o
// protocolo Expo Updates). OTA_PUBLISH_CMD troca o comando para outro servidor.
// Token: EOO_TOKEN do ambiente, senão o item "<slug>-ota-token" do Keychain do macOS, senão
// <RELEASE_CREDENTIALS_DIR>/ota-token. O valor nunca vai para a saída.
/* global process, console */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clearMetroCache } from './bundle-env.mjs';
import { assertProfiles, profileEnv } from './profiles.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function die(message) {
  console.error(`erro: ${message}`);
  process.exit(1);
}

const [channel, ...rest] = process.argv.slice(2);
const env = profileEnv(channel);
if (!env?.OTA_CHANNEL) die('uso: node scripts/ota-publish.mjs <staging|production> [-m "mensagem"] [--rollout-percentage N]');
try {
  assertProfiles();
} catch (err) {
  die(err.message);
}

const extra = [];
for (let i = 0; i < rest.length; i++) {
  const arg = rest[i];
  if (arg === '-m' || arg === '--message') {
    if (!rest[i + 1]) die('-m precisa de uma mensagem');
    extra.push('--message', rest[++i]);
  } else if (arg === '--rollout-percentage') {
    const n = Number(rest[++i]);
    if (!Number.isInteger(n) || n < 1 || n > 99) die('--rollout-percentage vai de 1 a 99');
    extra.push('--rollout-percentage', String(n));
  } else {
    die(`argumento desconhecido: ${arg}`);
  }
}

const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

// Worktree limpa: o update tem de ser reproduzível a partir de um commit.
const status = git('status', '--porcelain');
if (status.status !== 0) die('não é um repositório git');
if (status.stdout.trim()) die('worktree suja: commite ou descarte as mudanças antes de publicar');

// Produção sai da tag: o que está nas lojas + OTA é sempre uma versão nomeada.
if (channel === 'production') {
  const tags = git('tag', '--points-at', 'HEAD').stdout.split('\n').filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (!tags.length) {
    die(
      'OTA de produção só sai de um commit com tag vX.Y.Z. Hotfix: `git switch -c hotfix/<x> vX.Y.Z`, ' +
        'corrija, commite, `git tag vX.Y.(Z+1)` e publique dali (depois traga o fix para a main).',
    );
  }
  console.log(`==> tag ${tags.join(', ')}`);
}

const { expo } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
const { otaMissing } = require(join(root, 'app.config.js'));
const missing = otaMissing(expo, root);
if (missing.length) die(`falta a config de OTA: ${missing.join('; ')}`);

// Token: ambiente → Keychain → arquivo fora do repo.
if (!process.env.EOO_TOKEN && process.platform === 'darwin') {
  const r = spawnSync('security', ['find-generic-password', '-s', `${expo.slug}-ota-token`, '-w'], { encoding: 'utf8' });
  if (r.status === 0 && r.stdout.trim()) process.env.EOO_TOKEN = r.stdout.trim();
}
const credDir = resolve(process.env.RELEASE_CREDENTIALS_DIR || join(homedir(), '.config', expo.slug));
const tokenFile = join(credDir, 'ota-token');
if (!process.env.EOO_TOKEN && existsSync(tokenFile)) process.env.EOO_TOKEN = readFileSync(tokenFile, 'utf8').trim();
if (!process.env.EOO_TOKEN) die(`sem token de publicação: EOO_TOKEN, Keychain "${expo.slug}-ota-token" ou ${tokenFile}`);

function run(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ...env, EXPO_NO_DOTENV: '1', NODE_ENV: 'production' },
  });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const pkgName = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;
// O app importa os pacotes do workspace de dist/: um build velho embarcaria código velho.
run('pnpm', ['-w', 'exec', 'turbo', 'run', 'build', `--filter=${pkgName}^...`]);
// Sem isso o export reaproveita transformações com a URL de API de outro perfil.
clearMetroCache();

console.log(`==> publicando no canal ${channel} (API ${env.EXPO_PUBLIC_API_URL})`);
const [cmd, ...cmdArgs] = (process.env.OTA_PUBLISH_CMD || 'pnpm exec eoas publish').split(' ');
run(cmd, [
  ...cmdArgs,
  '--branch',
  env.OTA_CHANNEL,
  '--platform',
  'all',
  '--nonInteractive',
  '--packageRunner',
  'pnpm exec',
  ...extra,
]);
console.log(`==> publicado: aparelhos do canal ${channel} com o mesmo runtime recebem na próxima abertura`);
