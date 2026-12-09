// Estende o app.json com o que depende do perfil de build (scripts/profiles.mjs) e com o OTA
// self-hosted (expo-updates contra um servidor próprio compatível com o protocolo Expo Updates).
// Copie para apps/mobile/app.config.js. Detalhes: references/ota-self-hosted.md.
//
// - Servidor: `extra.ota.url` no app.json (ex.: https://<ota.dominio>/manifest). `extra.ota.appId`, se o
//   servidor hospeda vários apps, vai no header `expo-app-id`.
// - Assinatura: o servidor assina os manifests com a chave privada; `certs/ota-certificate.pem` (público,
//   commitado) entra em todo build e o app recusa manifest sem assinatura válida.
// - Canal: `OTA_CHANNEL` do perfil, enviado no header `expo-channel-name` e gravado no binário.
// - runtimeVersion: política `fingerprint` (hash do lado nativo; fingerprint.config.js diz o que conta).
//   Mudança só de JS mantém o hash e o update chega; mudança nativa troca o hash e pede build novo.
// - Boot: `ON_LOAD` com 3 s de `fallbackToCacheTimeout`: update que baixa em até 3 s já abre; mais lento,
//   abre na próxima abertura.
// - Sem URL ou sem certificado o OTA fica DESLIGADO e release.mjs / ota-publish.mjs recusam rodar.
// - `DISABLE_CODE_SIGNING=1` (scripts start/ios/android do package.json): o `expo start` não tem a chave
//   para assinar manifests de desenvolvimento. Build de release nunca define.
// - `APS_ENVIRONMENT`: ambiente APNs do expo-notifications; build de loja precisa de `production`.
/* global process, __dirname */
const { existsSync } = require('node:fs');
const { join } = require('node:path');

const OTA_CERTIFICATE = './certs/ota-certificate.pem';
const BOOT_UPDATE_TIMEOUT_MS = 3000;

/** O que falta para o app receber OTA (vazio quando está tudo certo). */
function otaMissing(config, root = __dirname) {
  const missing = [];
  const url = config.extra?.ota?.url;
  if (!url || url.includes('<')) missing.push('extra.ota.url no app.json');
  if (!existsSync(join(root, OTA_CERTIFICATE))) missing.push(`${OTA_CERTIFICATE} (certificado público de OTA)`);
  return missing;
}

function withOta(config, env = process.env, root = __dirname) {
  const runtimeVersion = { policy: 'fingerprint' };
  if (otaMissing(config, root).length > 0) {
    return { ...config, runtimeVersion, updates: { enabled: false } };
  }
  const signing =
    env.DISABLE_CODE_SIGNING === '1'
      ? {}
      : {
          codeSigningCertificate: OTA_CERTIFICATE,
          codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
        };
  const appId = config.extra.ota.appId;
  return {
    ...config,
    runtimeVersion,
    updates: {
      url: config.extra.ota.url,
      enabled: true,
      checkAutomatically: 'ON_LOAD',
      fallbackToCacheTimeout: BOOT_UPDATE_TIMEOUT_MS,
      ...signing,
      requestHeaders: {
        ...(appId ? { 'expo-app-id': appId } : null),
        'expo-channel-name': env.OTA_CHANNEL || 'development',
      },
    },
  };
}

function withApsEnvironment(config, env = process.env) {
  if (!env.APS_ENVIRONMENT) return config;
  return {
    ...config,
    ios: {
      ...config.ios,
      entitlements: { ...config.ios?.entitlements, 'aps-environment': env.APS_ENVIRONMENT },
    },
  };
}

module.exports = ({ config }) => withApsEnvironment(withOta(config));
module.exports.withOta = withOta;
module.exports.otaMissing = otaMissing;
