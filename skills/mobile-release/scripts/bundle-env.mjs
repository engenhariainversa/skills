// Impede que um bundle saia com o env de outro perfil.
// O cache de transformação do Metro (os.tmpdir()/metro-cache) não leva em conta os valores de
// EXPO_PUBLIC_*: depois de um build de staging, um build de produção reaproveita a transformação do
// arquivo que lê a URL e sai com a API de staging dentro. Por isso todo release/OTA começa com o cache
// vazio e todo binário é conferido antes de sair da máquina.
/* global console */
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profiles } from './profiles.mjs';

/** Apaga o cache de transformação do Metro: os EXPO_PUBLIC_* são embutidos com o env desta execução. */
export function clearMetroCache() {
  for (const dir of ['metro-cache', 'haste-map-metro']) {
    rmSync(join(tmpdir(), dir), { recursive: true, force: true });
  }
}

/**
 * Lança erro se o `bundle` (bytecode Hermes ou JS: as strings literais ficam intactas) não tiver a URL
 * da API deste perfil ou tiver a de outro perfil.
 */
export function assertBundleApiUrl(bundle, profile, label) {
  const expected = profiles[profile].EXPO_PUBLIC_API_URL;
  const others = Object.entries(profiles)
    .filter(([name]) => name !== profile)
    .map(([, env]) => env.EXPO_PUBLIC_API_URL)
    .filter((url) => url && url !== expected && !expected.startsWith(url));
  const text = bundle.toString('latin1');
  const wrong = others.filter((url) => text.includes(url));
  if (!text.includes(expected) || wrong.length > 0) {
    throw new Error(
      `${label}: o bundle não aponta para ${expected}` +
        (wrong.length ? ` (achei ${wrong.join(', ')})` : '') +
        '. Nada foi enviado.',
    );
  }
  console.log(`${label}: bundle aponta para ${expected}`);
}
