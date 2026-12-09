"use client";

import { CONSENT_REOPEN_EVENT, analyticsConfigFromEnv } from "./analytics-config";

const enabled = analyticsConfigFromEnv() !== null;

/**
 * Link "Cookies" do rodapé: reabre o aviso. Arquivo separado do aviso para o rodapé não puxar
 * o SDK. Sem config de analytics no build, não aparece.
 */
export function CookiePreferencesButton({ className, label = "Cookies" }: { className?: string; label?: string }) {
  if (!enabled) return null;
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(CONSENT_REOPEN_EVENT))}>
      {label}
    </button>
  );
}
