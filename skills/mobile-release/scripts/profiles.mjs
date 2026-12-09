// Perfis de build: o env que entra no binário nativo E no bundle de OTA publicado para ele.
// release.mjs e ota-publish.mjs exportam isto antes de rodar o Expo (com EXPO_NO_DOTENV=1), então
// o bundle nunca pega um .env local. Este arquivo substitui o eas.json: um lugar só por ambiente.
//
// Copie para apps/mobile/scripts/profiles.mjs e troque os placeholders.
const base = {
  EXPO_PUBLIC_API_MODE: 'http',
  // Ambiente APNs do expo-notifications: build de loja (TestFlight / App Store) precisa de `production`.
  APS_ENVIRONMENT: 'production',
};

/** @type {Record<'staging' | 'production', Record<string, string>>} */
export const profiles = {
  staging: {
    ...base,
    OTA_CHANNEL: 'staging',
    EXPO_PUBLIC_API_URL: 'https://<api-staging.dominio>',
  },
  production: {
    ...base,
    OTA_CHANNEL: 'production',
    EXPO_PUBLIC_API_URL: 'https://<api.dominio>',
  },
};

/** Env de um perfil, ou `undefined` para um nome desconhecido. */
export function profileEnv(name) {
  return Object.hasOwn(profiles, name) ? profiles[name] : undefined;
}

/** Valida as entradas (nome de variável e valor sem quebra de linha) antes de exportar. */
export function assertProfiles() {
  for (const [name, env] of Object.entries(profiles)) {
    for (const [key, value] of Object.entries(env)) {
      if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || /[\n\r]/.test(String(value))) {
        throw new Error(`perfil ${name}: entrada inválida ${key}`);
      }
      if (String(value).includes('<')) throw new Error(`perfil ${name}: ${key} ainda tem placeholder`);
    }
    if (env.OTA_CHANNEL !== name) throw new Error(`perfil ${name}: OTA_CHANNEL deve ser "${name}"`);
  }
}
