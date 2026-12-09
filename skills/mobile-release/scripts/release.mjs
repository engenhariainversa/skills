// Build de release nesta máquina (Mac), sem EAS na nuvem.
// Uso: node scripts/release.mjs <ios|android> <staging|production> [--no-upload]
//
// Os dois lados: pacotes do workspace recompilados, `expo prebuild --clean` com o env do perfil
// (scripts/profiles.mjs, EXPO_NO_DOTENV=1), cache do Metro vazio e o bundle conferido dentro do binário
// (a URL da API do perfil, e só ela) antes de qualquer envio.
// - ios: xcodebuild archive + export App Store com assinatura automática, autenticada pela API key do
//   App Store Connect (sem Apple ID logado no Xcode). Sem --no-upload, envia ao App Store Connect
//   (TestFlight) pelo próprio xcodebuild (-exportArchive com destination=upload).
// - android: APK (Firebase App Distribution / instalação direta) + AAB (Google Play), assinados pelas
//   propriedades android.injected.signing.* do Gradle: o build.gradle gerado fica intocado. A keystore
//   fica fora do repositório e a senha vem do ambiente ou do Keychain do macOS.
//
// Credenciais: RELEASE_CREDENTIALS_DIR (padrão ~/.config/<slug>), nunca dentro do repo.
//   release.env    ASC_KEY_ID, ASC_ISSUER_ID, [ASC_KEY_PATH], [APPLE_TEAM_ID], [ANDROID_KEYSTORE], [ANDROID_KEY_ALIAS]
//   AuthKey_<ASC_KEY_ID>.p8   chave da API do App Store Connect
//   android/upload.jks        keystore de upload (ou ANDROID_KEYSTORE)
//   senha: ANDROID_KEYSTORE_PASSWORD ou item "<slug>-android-keystore" do Keychain
// Variáveis do ambiente têm precedência sobre o release.env.
//
// buildNumber/versionCode NÃO sobem sozinhos: suba ios.buildNumber / android.versionCode no app.json
// acima do último enviado antes de cada build. O script recusa rodar sem eles.
/* global process, console */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertBundleApiUrl, clearMetroCache } from './bundle-env.mjs';
import { assertProfiles, profileEnv } from './profiles.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function die(message) {
  console.error(`\nerro: ${message}`);
  process.exit(1);
}

const [platform, profile, ...flags] = process.argv.slice(2);
const env = profileEnv(profile);
if (!['ios', 'android'].includes(platform) || !env) {
  die('uso: node scripts/release.mjs <ios|android> <staging|production> [--no-upload]');
}
const upload = !flags.includes('--no-upload');
try {
  assertProfiles();
} catch (err) {
  die(err.message);
}

// --- versão -----------------------------------------------------------------------------------
const { expo } = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
const buildNumber = platform === 'ios' ? expo.ios?.buildNumber : expo.android?.versionCode;
if (!expo.version || !buildNumber) {
  die(
    `app.json sem ${platform === 'ios' ? 'ios.buildNumber' : 'android.versionCode'} (ou sem version): ` +
      `defina acima do último build em ${platform === 'ios' ? 'App Store Connect' : 'Play Console'} (não é automático).`,
  );
}

// --- OTA configurado antes do 1º build -------------------------------------------------------
// Um binário sem URL/certificado de OTA nunca recebe update; refazer depois exige nova versão na loja.
const { otaMissing } = require(join(root, 'app.config.js'));
const missingOta = otaMissing(expo, root);
if (missingOta.length) die(`falta a config de OTA: ${missingOta.join('; ')} (references/ota-self-hosted.md)`);

// --- credenciais fora do repo ----------------------------------------------------------------
const repoRoot = gitRoot();
const credDir = resolve(process.env.RELEASE_CREDENTIALS_DIR || join(homedir(), '.config', expo.slug));
if (credDir.startsWith(repoRoot + '/')) die(`as credenciais não podem ficar dentro do repositório (${credDir})`);
const fileEnv = readEnvFile(join(credDir, 'release.env'));
const cfg = (key, fallback) => process.env[key] || fileEnv[key] || fallback;

// --- uma plataforma por vez ------------------------------------------------------------------
// Os dois builds dividem o cache do Metro (apagado aqui) e a máquina inteira; em paralelo, um estraga o outro.
const lock = join(tmpdir(), `${expo.slug}-release.lock`);
try {
  mkdirSync(lock);
} catch {
  die(`outro release em andamento (${lock}); se não houver, apague a pasta`);
}
process.on('exit', () => rmSync(lock, { recursive: true, force: true }));

const childEnv = { ...process.env, ...env, EXPO_NO_DOTENV: '1', NODE_ENV: 'production', CI: '1' };
function run(cmd, args, cwd = root) {
  console.log(`\n$ ${cmd} ${args.map((a) => (/password/i.test(a) ? a.replace(/=.*/, '=•••') : a)).join(' ')}`);
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env: childEnv });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

const out = join(root, 'build');
mkdirSync(out, { recursive: true });
const tag = `${expo.version}-${buildNumber}-${profile}`;
const pkgName = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name;
console.log(`==> ${platform} ${profile}: ${expo.version} (${buildNumber}), API ${env.EXPO_PUBLIC_API_URL}, canal ${env.OTA_CHANNEL}`);

// O app importa os pacotes do workspace de dist/: um build velho embarcaria código velho.
run('pnpm', ['-w', 'exec', 'turbo', 'run', 'build', `--filter=${pkgName}^...`]);
run('pnpm', ['exec', 'expo', 'prebuild', '--platform', platform, '--clean']);
clearMetroCache();

function checkBundle(buffer, label) {
  try {
    assertBundleApiUrl(buffer, profile, label);
  } catch (err) {
    die(err.message);
  }
}

if (platform === 'android') buildAndroid();
else buildIos();

// ---------------------------------------------------------------------------------------------
function buildAndroid() {
  const keystore = resolve(cfg('ANDROID_KEYSTORE', join(credDir, 'android', 'upload.jks')));
  const alias = cfg('ANDROID_KEY_ALIAS', 'upload');
  if (!existsSync(keystore)) die(`keystore não encontrada em ${keystore} (references/credentials.md)`);
  if (keystore.startsWith(repoRoot + '/')) die('a keystore não pode ficar dentro do repositório');
  let password = process.env.ANDROID_KEYSTORE_PASSWORD;
  if (!password && process.platform === 'darwin') {
    const r = spawnSync('security', ['find-generic-password', '-s', `${expo.slug}-android-keystore`, '-w'], {
      encoding: 'utf8',
    });
    if (r.status === 0) password = r.stdout.trim();
  }
  if (!password) die(`sem senha da keystore: ANDROID_KEYSTORE_PASSWORD ou item "${expo.slug}-android-keystore" no Keychain`);
  if (!process.env.ANDROID_HOME) die('defina ANDROID_HOME (Android SDK)');

  // O limite padrão do daemon (2 GB) estoura no lint do release.
  run(
    './gradlew',
    [
      'assembleRelease',
      'bundleRelease',
      '--console=plain',
      '-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g',
      `-Pandroid.injected.signing.store.file=${keystore}`,
      `-Pandroid.injected.signing.store.password=${password}`,
      `-Pandroid.injected.signing.key.alias=${alias}`,
      `-Pandroid.injected.signing.key.password=${password}`,
    ],
    join(root, 'android'),
  );
  const apkSrc = join(root, 'android/app/build/outputs/apk/release/app-release.apk');
  const aabSrc = join(root, 'android/app/build/outputs/bundle/release/app-release.aab');
  checkBundle(unzipEntry(apkSrc, 'assets/index.android.bundle'), 'APK');
  checkBundle(unzipEntry(aabSrc, 'base/assets/index.android.bundle'), 'AAB');
  const apk = join(out, `${expo.slug}-${tag}.apk`);
  const aab = join(out, `${expo.slug}-${tag}.aab`);
  copyFileSync(apkSrc, apk);
  copyFileSync(aabSrc, aab);
  console.log(`\nAPK: ${apk}\nAAB: ${aab}`);
  console.log(
    '\nTestadores (Firebase App Distribution):\n' +
      `  npx firebase-tools appdistribution:distribute ${apk} --app <firebase-android-app-id> --groups <grupo> --release-notes "<o que mudou>"\n` +
      'Google Play: o 1º AAB vai à mão pelo Play Console (trilha de teste interno); depois, pela API ou pelo console.',
  );
}

function buildIos() {
  const keyId = cfg('ASC_KEY_ID');
  const issuerId = cfg('ASC_ISSUER_ID');
  const keyPath = resolve(cfg('ASC_KEY_PATH', join(credDir, `AuthKey_${keyId}.p8`)));
  const teamId = cfg('APPLE_TEAM_ID', expo.ios?.appleTeamId);
  if (!keyId || !issuerId || !existsSync(keyPath)) {
    die('defina ASC_KEY_ID e ASC_ISSUER_ID (API key do App Store Connect) e guarde a .p8 em ' + keyPath);
  }
  if (!teamId) die('defina ios.appleTeamId no app.json (ou APPLE_TEAM_ID)');
  const auth = [
    '-allowProvisioningUpdates',
    '-authenticationKeyPath',
    keyPath,
    '-authenticationKeyID',
    keyId,
    '-authenticationKeyIssuerID',
    issuerId,
  ];
  const workspace = readdirSync(join(root, 'ios')).find((f) => f.endsWith('.xcworkspace'));
  if (!workspace) die('o prebuild não gerou o .xcworkspace');
  const scheme = workspace.replace(/\.xcworkspace$/, '');
  const archive = join(out, `${scheme}-${tag}.xcarchive`);
  rmSync(archive, { recursive: true, force: true });
  run('xcodebuild', [
    'archive',
    '-workspace',
    join(root, 'ios', workspace),
    '-scheme',
    scheme,
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-archivePath',
    archive,
    ...auth,
    `DEVELOPMENT_TEAM=${teamId}`,
    'CODE_SIGN_STYLE=Automatic',
  ]);
  const appDir = join(archive, 'Products/Applications');
  const app = readdirSync(appDir).find((f) => f.endsWith('.app'));
  checkBundle(readFileSync(join(appDir, app, 'main.jsbundle')), 'archive iOS');

  const exportWith = (destination, dir) => {
    const plist = join(out, `ExportOptions-${destination}.plist`);
    writeFileSync(plist, exportOptions(destination, teamId));
    rmSync(dir, { recursive: true, force: true });
    run('xcodebuild', ['-exportArchive', '-archivePath', archive, '-exportOptionsPlist', plist, '-exportPath', dir, ...auth]);
  };
  const exportDir = join(out, `ios-${tag}`);
  exportWith('export', exportDir);
  const ipa = readdirSync(exportDir).find((f) => f.endsWith('.ipa'));
  if (!ipa) die('o export não gerou o .ipa');
  const finalIpa = join(out, `${expo.slug}-${tag}.ipa`);
  renameSync(join(exportDir, ipa), finalIpa);
  console.log(`\nIPA: ${finalIpa}`);
  if (!upload) return;
  exportWith('upload', join(out, `ios-${tag}-upload`));
  console.log(`\n${expo.version} (${buildNumber}) enviado ao App Store Connect; aparece no TestFlight depois do processamento.`);
}

function exportOptions(destination, teamId) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>${destination}</string>
  <key>teamID</key><string>${teamId}</string>
  <key>signingStyle</key><string>automatic</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
`;
}

/** Um arquivo de dentro de um zip (APK/AAB), como Buffer. */
function unzipEntry(zip, entry) {
  const r = spawnSync('unzip', ['-p', zip, entry], { maxBuffer: 1 << 30 });
  if (r.status !== 0) die(`não consegui ler ${entry} de ${zip}`);
  return r.stdout;
}

/** KEY=valor por linha (comentários e aspas simples/duplas aceitos). Nada é impresso. */
function readEnvFile(file) {
  const values = {};
  if (!existsSync(file)) return values;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) values[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

function gitRoot() {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : resolve(root, '../..');
}
