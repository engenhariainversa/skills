import type { Analytics } from "firebase/analytics";
import { analyticsConfigFromEnv } from "./analytics-config";

/**
 * GA4 via Firebase, só no navegador e só depois do consentimento. O SDK entra por `import()`:
 * quem não aceita não baixa nada e o bundle inicial não muda. Antes do início os eventos ficam
 * numa fila curta.
 *
 * page_view é manual (`send_page_view: false`): o App Router navega sem recarregar. No GA4,
 * desligue "mudanças de página com base no histórico" da medição otimizada, senão conta em dobro.
 */
type Params = Record<string, string | number>;

let analytics: Analytics | null = null;
let starting: Promise<void> | null = null;
let queue: { name: string; params?: Params }[] = [];

export function startAnalytics(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (analytics) {
    // Aceitou de novo depois de recusar na mesma visita: só religa a coleta.
    const instance = analytics;
    return import("firebase/analytics").then(({ setAnalyticsCollectionEnabled }) => setAnalyticsCollectionEnabled(instance, true));
  }
  starting ??= init().catch(() => {
    // Bloqueador, navegador sem IndexedDB ou rede fora: o app segue sem medição.
    queue = [];
  });
  return starting;
}

async function init() {
  const config = analyticsConfigFromEnv();
  if (!config) return;
  const [{ getApps, initializeApp }, { initializeAnalytics, isSupported, logEvent, setAnalyticsCollectionEnabled }] = await Promise.all([
    import("firebase/app"),
    import("firebase/analytics"),
  ]);
  if (!(await isSupported())) return;
  const app = getApps()[0] ?? initializeApp(config);
  analytics = initializeAnalytics(app, { config: { send_page_view: false } });
  setAnalyticsCollectionEnabled(analytics, true);
  for (const e of queue) logEvent(analytics, e.name, e.params);
  queue = [];
}

/** Sem consentimento (não iniciado) o evento é descartado. Nunca mande dado pessoal. */
export function trackEvent(name: string, params?: Params) {
  if (analytics) {
    const instance = analytics;
    void import("firebase/analytics").then(({ logEvent }) => logEvent(instance, name, params));
  } else if (starting && queue.length < 20) {
    queue.push({ name, params });
  }
}

/** `path` já anonimizado (ver lib/anonymize-path.ts): sem ids, sem query, sem âncora. */
export function trackPageView(path: string) {
  trackEvent("page_view", { page_path: path, page_location: `${window.location.origin}${path}`, page_title: document.title });
}

/** Consentimento revogado: para a coleta e apaga os cookies do GA (_ga, _ga_*) em todo domínio possível. */
export async function stopAnalytics() {
  queue = [];
  if (analytics) {
    const instance = analytics;
    const { setAnalyticsCollectionEnabled } = await import("firebase/analytics");
    setAnalyticsCollectionEnabled(instance, false);
  }
  const host = window.location.hostname;
  const parts = host.split(".");
  const domains = ["", host, `.${host}`, `.${parts.slice(-3).join(".")}`, `.${parts.slice(-2).join(".")}`];
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim();
    if (!name || !(name === "_ga" || name.startsWith("_ga_"))) continue;
    for (const domain of domains) document.cookie = `${name}=; Max-Age=0; path=/${domain ? `; domain=${domain}` : ""}`;
  }
}
