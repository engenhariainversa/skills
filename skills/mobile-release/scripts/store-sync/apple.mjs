// Lado iOS do store-sync: App Store Connect API com JWT da API key do team (a mesma .p8 do release).
// Edita só a versão em preparação; nunca muda versionString, não escolhe build, não envia para revisão.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { diffFields, screenshotFiles } from './common.mjs';

const BASE = 'https://api.appstoreconnect.apple.com';
const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
const LIVE = new Set(['READY_FOR_SALE', 'READY_FOR_DISTRIBUTION', 'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE']);
const md5 = (file) => crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');

/** JWT ES256 de 20 min (o máximo aceito), assinado com a .p8. */
function ascToken({ keyId, issuerId, keyPath }) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'ES256', kid: keyId, typ: 'JWT' })}.${b64({ iss: issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' })}`;
  const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
  const sig = crypto.sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' });
  return `${unsigned}.${sig.toString('base64url')}`;
}

export function createAscClient(creds) {
  let token = null;
  let tokenAt = 0;
  async function request(method, p, body) {
    if (!token || Date.now() / 1000 - tokenAt > 900) {
      token = ascToken(creds);
      tokenAt = Date.now() / 1000;
    }
    const url = p.startsWith('http') ? p : `${BASE}${p}`;
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const detail = (json?.errors ?? []).map((e) => `${e.code}: ${e.detail ?? e.title}`).join('; ');
      throw new Error(`App Store Connect ${method} ${url.replace(BASE, '')} → ${res.status} ${detail}`);
    }
    return json;
  }
  async function list(p) {
    const out = [];
    for (let next = p; next; ) {
      const page = await request('GET', next);
      out.push(...(Array.isArray(page.data) ? page.data : [page.data]));
      next = page.links?.next ?? null;
    }
    return out;
  }
  return { get: (p) => request('GET', p), list, post: (p, b) => request('POST', p, b), patch: (p, b) => request('PATCH', p, b), del: (p) => request('DELETE', p) };
}

export async function readIosState(client, { bundleId, locale, screenshotTypes }) {
  const [app] = await client.list(`/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`);
  if (!app) throw new Error(`app ${bundleId} não existe no App Store Connect (crie à mão, references/credentials.md)`);
  const infos = await client.list(`/v1/apps/${app.id}/appInfos`);
  const info = infos.find((i) => !LIVE.has(i.attributes.state ?? i.attributes.appStoreState)) ?? infos[0];
  const infoLocs = await client.list(`/v1/appInfos/${info.id}/appInfoLocalizations`);
  const versions = await client.list(`/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS`);
  const version = versions.find((v) => EDITABLE.has(v.attributes.appStoreState ?? v.attributes.appVersionState)) ?? null;
  const hasLiveVersion = versions.some((v) => LIVE.has(v.attributes.appStoreState));
  let versionLoc = null;
  let review = null;
  const screenshots = {};
  if (version) {
    const vlocs = await client.list(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`);
    versionLoc = vlocs.find((l) => l.attributes.locale === locale) ?? null;
    review = (await client.get(`/v1/appStoreVersions/${version.id}/appStoreReviewDetail`))?.data ?? null;
    if (versionLoc) {
      const sets = await client.list(`/v1/appStoreVersionLocalizations/${versionLoc.id}/appScreenshotSets`);
      for (const type of screenshotTypes) {
        const set = sets.find((s) => s.attributes.screenshotDisplayType === type) ?? null;
        screenshots[type] = { set, shots: set ? await client.list(`/v1/appScreenshotSets/${set.id}/appScreenshots`) : [] };
      }
    }
  }
  return { app, info, infoLoc: infoLocs.find((l) => l.attributes.locale === locale) ?? null, version, hasLiveVersion, versionLoc, review, screenshots };
}

/** Plano iOS: [{ label, changes, apply }]. `review` vem do review.env fora do git. */
export function planIos(client, state, { config, texts, assetsDir }, { review = {}, warn }) {
  const steps = [];
  const { locale } = config;

  if (state.infoLoc) {
    const want = { name: texts.name, subtitle: texts.subtitle, privacyPolicyUrl: config.urls.privacyPolicy };
    const changes = diffFields(state.infoLoc.attributes, want);
    if (changes.length)
      steps.push({
        label: `Informações do app (${locale})`,
        changes,
        apply: () => client.patch(`/v1/appInfoLocalizations/${state.infoLoc.id}`, { data: { type: 'appInfoLocalizations', id: state.infoLoc.id, attributes: Object.fromEntries(changes.map((c) => [c.field, c.to])) } }),
      });
  } else warn(`o app não tem o idioma ${locale} nas informações: crie no App Store Connect`);

  const v = state.version;
  if (!v) {
    warn('nenhuma versão em preparação: crie a versão no App Store Connect (o número = expo.version do build)');
    return steps;
  }
  const vLabel = `Versão ${v.attributes.versionString}`;
  if (config.copyright) {
    const changes = diffFields(v.attributes, { copyright: config.copyright });
    if (changes.length) steps.push({ label: `${vLabel}: copyright`, changes, apply: () => client.patch(`/v1/appStoreVersions/${v.id}`, { data: { type: 'appStoreVersions', id: v.id, attributes: { copyright: config.copyright } } }) });
  }

  if (state.versionLoc) {
    // "Novidades" não existe na primeira versão: a Apple recusa o campo.
    const want = {
      description: texts.description,
      keywords: texts.keywords,
      promotionalText: texts.promotional_text,
      supportUrl: config.urls.support,
      marketingUrl: config.urls.marketing,
      whatsNew: state.hasLiveVersion ? texts.release_notes : null,
    };
    const changes = diffFields(state.versionLoc.attributes, want);
    if (changes.length)
      steps.push({
        label: `${vLabel}: textos (${locale})`,
        changes,
        apply: () => client.patch(`/v1/appStoreVersionLocalizations/${state.versionLoc.id}`, { data: { type: 'appStoreVersionLocalizations', id: state.versionLoc.id, attributes: Object.fromEntries(changes.map((c) => [c.field, c.to])) } }),
      });
  }

  const reviewWant = {
    contactFirstName: review.REVIEW_CONTACT_FIRST_NAME ?? null,
    contactLastName: review.REVIEW_CONTACT_LAST_NAME ?? null,
    contactPhone: review.REVIEW_CONTACT_PHONE ?? null,
    contactEmail: review.REVIEW_CONTACT_EMAIL ?? null,
    demoAccountRequired: config.ios.demoAccountRequired ?? null,
    demoAccountName: review.REVIEW_DEMO_USER ?? null,
    demoAccountPassword: review.REVIEW_DEMO_PASSWORD ?? null,
    notes: texts.review_notes,
  };
  const reviewChanges = diffFields(state.review?.attributes, reviewWant, { secrets: ['demoAccountPassword'] });
  if (reviewChanges.length) {
    const attributes = Object.fromEntries(reviewChanges.map((c) => [c.field, c.to]));
    steps.push({
      label: `${vLabel}: informações para a revisão`,
      changes: reviewChanges,
      apply: () =>
        state.review
          ? client.patch(`/v1/appStoreReviewDetails/${state.review.id}`, { data: { type: 'appStoreReviewDetails', id: state.review.id, attributes } })
          : client.post('/v1/appStoreReviewDetails', { data: { type: 'appStoreReviewDetails', attributes, relationships: { appStoreVersion: { data: { type: 'appStoreVersions', id: v.id } } } } }),
    });
  }

  // Capturas: compara MD5 e ordem; se algo difere, troca o conjunto inteiro.
  if (state.versionLoc) {
    for (const [type, group] of Object.entries(config.ios.screenshots ?? {})) {
      const files = screenshotFiles(group, assetsDir);
      if (!files.length) {
        warn(`capturas ${type}: nenhum PNG em screenshots/${group} (rode o gerador da skill store-assets)`);
        continue;
      }
      const current = state.screenshots[type] ?? { set: null, shots: [] };
      if (current.shots.map((s) => s.attributes.sourceFileChecksum).join() === files.map(md5).join()) continue;
      steps.push({
        label: `${vLabel}: capturas ${type}`,
        changes: [{ field: 'arquivos', from: current.shots.map((s) => s.attributes.fileName).join(', ') || null, to: files.map((f) => path.basename(f)).join(', ') }],
        apply: () => replaceScreenshots(client, state.versionLoc.id, type, current, files),
      });
    }
  }
  return steps;
}

/** Apaga as capturas do conjunto e envia as novas em ordem (reserva → PUT das partes → confirma com MD5). */
async function replaceScreenshots(client, versionLocId, type, current, files) {
  let setId = current.set?.id;
  if (!setId) {
    const created = await client.post('/v1/appScreenshotSets', {
      data: { type: 'appScreenshotSets', attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: { data: { type: 'appStoreVersionLocalizations', id: versionLocId } } } },
    });
    setId = created.data.id;
  }
  for (const shot of current.shots) await client.del(`/v1/appScreenshots/${shot.id}`);
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    const reserved = await client.post('/v1/appScreenshots', {
      data: { type: 'appScreenshots', attributes: { fileName: path.basename(file), fileSize: bytes.length }, relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: setId } } } },
    });
    for (const op of reserved.data.attributes.uploadOperations) {
      const headers = Object.fromEntries((op.requestHeaders ?? []).map((h) => [h.name, h.value]));
      const res = await fetch(op.url, { method: op.method, headers, body: bytes.subarray(op.offset, op.offset + op.length) });
      if (!res.ok) throw new Error(`upload de ${path.basename(file)} falhou: ${res.status}`);
    }
    await client.patch(`/v1/appScreenshots/${reserved.data.id}`, { data: { type: 'appScreenshots', id: reserved.data.id, attributes: { uploaded: true, sourceFileChecksum: md5(file) } } });
  }
}
