"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { startAnalytics, stopAnalytics, trackPageView } from "./analytics";
import { CONSENT_REOPEN_EVENT, CONSENT_STORAGE_KEY, analyticsConfigFromEnv, parseConsent, type AnalyticsConsent as Consent } from "./analytics-config";

const enabled = analyticsConfigFromEnv() !== null;

function readConsent(): Consent | null {
  try {
    return parseConsent(window.localStorage.getItem(CONSENT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function saveConsent(consent: Consent) {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, consent);
  } catch {
    // Armazenamento bloqueado: vale só para esta visita.
  }
}

type Props = {
  privacyHref: string;
  /** Caminho do page_view, já sem ids e tokens. Padrão: o caminho como está. */
  pagePath?: (pathname: string) => string;
  labels?: { text: string; privacy: string; accept: string; decline: string; region: string };
};

const PT_BR = {
  region: "Aviso de cookies",
  text: "Usamos cookies de analytics para entender como o site é usado, só se você aceitar. Saiba mais na",
  privacy: "política de privacidade",
  accept: "Aceitar",
  decline: "Recusar",
};

/**
 * Aviso de cookies + analytics (LGPD), o mesmo na landing e nos painéis. Nada é medido antes
 * do "Aceitar". Renderiza só depois de montar (a escolha vive no localStorage), em posição
 * fixa: não desloca o layout nem pesa na primeira pintura. Recusar e Aceitar têm o mesmo peso.
 */
export function AnalyticsConsent({ privacyHref, pagePath, labels = PT_BR }: Props) {
  const pathname = usePathname();
  const [consent, setConsent] = useState<Consent | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const path = pagePath ? pagePath(pathname) : pathname;

  useEffect(() => {
    if (!enabled) return;
    const stored = readConsent();
    setConsent(stored);
    setOpen(stored === null);
    const reopen = () => setOpen(true);
    window.addEventListener(CONSENT_REOPEN_EVENT, reopen);
    return () => window.removeEventListener(CONSENT_REOPEN_EVENT, reopen);
  }, []);

  useEffect(() => {
    if (consent !== "granted") return;
    void startAnalytics();
    trackPageView(path);
  }, [consent, path]);

  if (!enabled || !open) return null;

  const choose = (choice: Consent) => {
    saveConsent(choice);
    if (choice === "denied" && consent === "granted") void stopAnalytics();
    setConsent(choice);
    setOpen(false);
  };

  return (
    <section aria-label={labels.region} className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-xl border bg-card p-4 shadow-lg">
      <p className="text-sm">
        {labels.text}{" "}
        <a href={privacyHref} className="underline underline-offset-4">
          {labels.privacy}
        </a>
        .
      </p>
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="h-11 rounded-md border px-4" onClick={() => choose("denied")}>
          {labels.decline}
        </button>
        <button type="button" className="h-11 rounded-md bg-primary px-4 text-primary-foreground" onClick={() => choose("granted")}>
          {labels.accept}
        </button>
      </div>
    </section>
  );
}
