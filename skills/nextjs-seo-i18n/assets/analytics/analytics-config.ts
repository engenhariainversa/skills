import type { FirebaseOptions } from "firebase/app";

// Pacote sem @types/node: o Next troca `process.env.NEXT_PUBLIC_*` pelo valor no build de cada app.
declare const process: { env: Record<string, string | undefined> };

/**
 * Config web do Firebase (GA4). Valores públicos, embutidos no build; cada `process.env.X`
 * precisa aparecer por extenso para o Next fazer a troca. Sem apiKey, appId ou measurementId:
 * `null`, e o aviso de cookies nem aparece (dev, CI, painel sem analytics).
 */
export function analyticsConfigFromEnv(
  env: Record<string, string | undefined> = {
    NEXT_PUBLIC_FIREBASE_API_KEY: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    NEXT_PUBLIC_FIREBASE_APP_ID: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
  },
): FirebaseOptions | null {
  const value = (name: string) => env[name]?.trim() || undefined;
  const config: FirebaseOptions = {
    apiKey: value("NEXT_PUBLIC_FIREBASE_API_KEY"),
    authDomain: value("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN"),
    projectId: value("NEXT_PUBLIC_FIREBASE_PROJECT_ID"),
    appId: value("NEXT_PUBLIC_FIREBASE_APP_ID"),
    measurementId: value("NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID"),
  };
  return config.apiKey && config.appId && config.measurementId ? config : null;
}

/** Escolha do aviso, guardada no navegador. Sem escolha: aviso aberto e nada medido. */
export type AnalyticsConsent = "granted" | "denied";
export const CONSENT_STORAGE_KEY = "<app>:analytics-consent";
/** Evento da janela que reabre o aviso (link "Cookies" do rodapé). */
export const CONSENT_REOPEN_EVENT = "<app>:consent-reopen";

export function parseConsent(raw: string | null | undefined): AnalyticsConsent | null {
  return raw === "granted" || raw === "denied" ? raw : null;
}
