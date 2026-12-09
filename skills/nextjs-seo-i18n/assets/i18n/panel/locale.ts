/**
 * Idiomas da interface do painel, os mesmos em todo painel do monorepo (ponha em
 * `@repo/ui` ou no pacote do shell). Idiomas de CONTEÚDO são outra lista, do backend.
 */
export const UI_LOCALES = ["pt-BR", "en", "es"] as const;
export type UiLocale = (typeof UI_LOCALES)[number];
export const DEFAULT_UI_LOCALE: UiLocale = "pt-BR";
/** Para navegador cujo idioma não tem catálogo. */
export const FALLBACK_UI_LOCALE: UiLocale = "en";
/** Gravado no login (a partir de `User.locale`) e no seletor de idioma. */
export const LOCALE_COOKIE = "NEXT_LOCALE";

/** Catálogo para a língua de uma tag BCP 47 (`pt-PT` → `pt-BR`), ou null. */
function matchUiLocale(tag: string): UiLocale | null {
  const base = tag.toLowerCase().split("-")[0];
  if (base === "pt") return "pt-BR";
  if (base === "en") return "en";
  if (base === "es") return "es";
  return null;
}

export function toUiLocale(tag: string | null | undefined): UiLocale {
  if (!tag) return DEFAULT_UI_LOCALE;
  if ((UI_LOCALES as readonly string[]).includes(tag)) return tag as UiLocale;
  return matchUiLocale(tag) ?? DEFAULT_UI_LOCALE;
}

/** Melhor idioma suportado do Accept-Language, por q-value e depois pela ordem. */
export function fromAcceptLanguage(header: string | null | undefined): UiLocale {
  const ranked = (header ?? "")
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const weight = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter(({ tag, weight }) => tag && tag !== "*" && weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  for (const { tag } of ranked) {
    const locale = matchUiLocale(tag);
    if (locale) return locale;
  }
  return FALLBACK_UI_LOCALE;
}

/** Escolha anterior (cookie) vence o navegador. */
export function resolveUiLocale(cookie: string | null | undefined, acceptLanguage: string | null | undefined): UiLocale {
  return cookie ? toUiLocale(cookie) : fromAcceptLanguage(acceptLanguage);
}
