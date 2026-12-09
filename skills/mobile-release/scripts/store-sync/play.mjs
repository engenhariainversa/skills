// Lado Android do store-sync: Google Play Android Developer API v3 com a conta de serviço (JSON fora do
// git). Tudo dentro de uma "edit"; commit com changesNotSentForReview=true (nunca envia para revisão).
// A API só edita a ficha de um app que JÁ tem um pacote enviado: o 1º AAB vai à mão pelo Play Console.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { diffFields, screenshotFiles } from './common.mjs';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const UPLOAD = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Token OAuth da conta de serviço (JWT RS256 → token endpoint). */
export async function serviceAccountToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const tokenUri = sa.token_uri ?? 'https://oauth2.googleapis.com/token';
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: SCOPE, aud: tokenUri, iat: now, exp: now + 3600 })}`;
  const sig = crypto.sign('sha256', Buffer.from(unsigned), sa.private_key).toString('base64url');
  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`token da conta de serviço recusado: ${res.status} ${json.error ?? ''}`);
  return json.access_token;
}

export function createPlayClient(token, packageName) {
  async function request(method, url, { json, body, contentType } = {}) {
    const headers = { Authorization: `Bearer ${token}` };
    if (json !== undefined) headers['Content-Type'] = 'application/json';
    if (contentType) headers['Content-Type'] = contentType;
    const res = await fetch(url, { method, headers, body: json !== undefined ? JSON.stringify(json) : body });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error(`Google Play ${method} ${url.replace(API, '').replace(UPLOAD, '')} → ${res.status} ${data?.error?.message ?? ''}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  const app = `${API}/${encodeURIComponent(packageName)}`;
  const up = `${UPLOAD}/${encodeURIComponent(packageName)}`;
  return {
    insertEdit: () => request('POST', `${app}/edits`, { json: {} }),
    deleteEdit: (e) => request('DELETE', `${app}/edits/${e}`),
    commitEdit: (e) => request('POST', `${app}/edits/${e}:commit?changesNotSentForReview=true`),
    getDetails: (e) => request('GET', `${app}/edits/${e}/details`),
    patchDetails: (e, d) => request('PATCH', `${app}/edits/${e}/details`, { json: d }),
    getListing: (e, lang) => request('GET', `${app}/edits/${e}/listings/${lang}`).catch((err) => (err.status === 404 ? null : Promise.reject(err))),
    putListing: (e, lang, l) => request('PUT', `${app}/edits/${e}/listings/${lang}`, { json: l }),
    listImages: async (e, lang, type) => (await request('GET', `${app}/edits/${e}/listings/${lang}/${type}`))?.images ?? [],
    deleteAllImages: (e, lang, type) => request('DELETE', `${app}/edits/${e}/listings/${lang}/${type}`),
    uploadImage: (e, lang, type, file) => request('POST', `${up}/edits/${e}/listings/${lang}/${type}?uploadType=media`, { body: fs.readFileSync(file), contentType: 'image/png' }),
  };
}

function imageFiles(config, assetsDir) {
  const out = {};
  for (const [type, group] of Object.entries(config.android.screenshots ?? {})) out[type] = screenshotFiles(group, assetsDir);
  if (config.android.featureGraphic) out.featureGraphic = [path.join(assetsDir, config.android.featureGraphic)];
  if (config.android.icon) out.icon = [path.join(assetsDir, config.android.icon)];
  return out;
}

export async function readAndroidState(play, editId, { config, assetsDir }) {
  const lang = config.android.defaultLanguage;
  const details = await play.getDetails(editId);
  const listing = await play.getListing(editId, lang);
  const images = {};
  for (const type of Object.keys(imageFiles(config, assetsDir))) images[type] = listing ? await play.listImages(editId, lang, type) : [];
  return { details, listing, images };
}

/** `state` null = sem credenciais (dry-run): tudo aparece como novo. */
export function planAndroid(play, editId, state, { config, texts, assetsDir }) {
  const lang = config.android.defaultLanguage;
  const steps = [];
  const detailsWant = { defaultLanguage: lang, contactEmail: config.contactEmail, contactWebsite: config.urls.marketing };
  const detailsChanges = diffFields(state?.details, detailsWant);
  if (detailsChanges.length) steps.push({ label: 'Detalhes do app (contato e idioma padrão)', changes: detailsChanges, apply: () => play.patchDetails(editId, detailsWant) });

  const listingWant = { title: texts.name, shortDescription: texts.short_description, fullDescription: texts.description };
  const listingChanges = diffFields(state?.listing, listingWant);
  if (listingChanges.length) steps.push({ label: `Ficha da loja (${lang})`, changes: listingChanges, apply: () => play.putListing(editId, lang, { language: lang, ...listingWant }) });

  for (const [type, files] of Object.entries(imageFiles(config, assetsDir))) {
    const present = files.filter((f) => fs.existsSync(f));
    if (!present.length) continue;
    const have = (state?.images?.[type] ?? []).map((i) => i.sha256);
    if (have.join() === present.map(sha256).join()) continue;
    steps.push({
      label: `Imagens ${type}`,
      changes: [{ field: 'arquivos', from: have.length ? `${have.length} imagem(ns)` : null, to: present.map((f) => path.basename(f)).join(', ') }],
      apply: async () => {
        await play.deleteAllImages(editId, lang, type);
        for (const f of present) await play.uploadImage(editId, lang, type, f);
      },
    });
  }
  return steps;
}
