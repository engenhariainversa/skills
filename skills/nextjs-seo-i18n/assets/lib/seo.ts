import type { Metadata } from "next";
import { routing } from "@/i18n/routing";

export type Locale = (typeof routing.locales)[number];

/** Endereço público do site. Lido no build: as páginas são pré-renderizadas. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "https://example.com").replace(/\/+$/, "");

/** Nome da marca, igual em metadata, JSON-LD, og.png e llms.txt. */
export const SITE_NAME = "Produto";

/**
 * Toda página pública, pela chave do catálogo (`meta.<chave>`): caminho sem o prefixo de idioma,
 * dia da última mudança do conteúdo (vira o `lastmod` do sitemap) e o pai, para o breadcrumb.
 * Mudou o texto da página? Atualize `updated`. Página nova entra aqui e no teste do HTML.
 */
export const PAGES = {
  home: { path: "/", updated: "2026-01-15" },
  pricing: { path: "/precos", updated: "2026-01-15", parent: "home" },
  terms: { path: "/termos", updated: "2026-01-10", parent: "home" },
} as const satisfies Record<string, { path: string; updated: string; parent?: string }>;

export type PageKey = keyof typeof PAGES;

/** Open Graph escreve idioma_TERRITÓRIO. Um por idioma de `routing.locales`. */
const OG_LOCALE: Record<Locale, string> = { "pt-BR": "pt_BR", en: "en_US", es: "es_ES" };

/** O idioma padrão mora na raiz (`localePrefix: "as-needed"`); os outros ganham prefixo. */
export function localePath(locale: string, path: string): string {
  const prefix = locale === routing.defaultLocale ? "" : `/${locale}`;
  return path === "/" ? prefix || "/" : `${prefix}${path}`;
}

/** A raiz sai sem barra final, do jeito que o Next imprime canonical e hreflang. */
export function absoluteUrl(locale: string, path: string): string {
  const p = localePath(locale, path);
  return p === "/" ? SITE_URL : `${SITE_URL}${p}`;
}

/** hreflang de todos os idiomas mais `x-default`: o mesmo conjunto em todas as versões (recíproco). */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(routing.locales.map((l) => [l, absoluteUrl(l, path)])),
    "x-default": absoluteUrl(routing.defaultLocale, path),
  };
}

/** Imagem de compartilhamento gerada por `app/og.png/route.tsx`. */
export const OG_IMAGE = { url: `${SITE_URL}/og.png`, width: 1200, height: 630, alt: SITE_NAME };

export function pageMetadata(locale: Locale, page: PageKey, title: string, description: string): Metadata {
  return pathMetadata(locale, PAGES[page].path, title, description);
}

/** A mesma metadata para página conhecida só pelo caminho (post, doc, perfil). */
export function pathMetadata(locale: string, path: string, title: string, description: string): Metadata {
  const url = absoluteUrl(locale, path);
  return {
    title,
    description,
    alternates: { canonical: url, languages: languageAlternates(path) },
    openGraph: {
      type: "website",
      url,
      siteName: SITE_NAME,
      title,
      description,
      locale: OG_LOCALE[locale as Locale],
      alternateLocale: routing.locales.filter((l) => l !== locale).map((l) => OG_LOCALE[l]),
      images: [OG_IMAGE],
    },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE.url] },
  };
}

/** Do início até `page`, seguindo `parent`: alimenta o BreadcrumbList e o breadcrumb visível. */
export function breadcrumbTrail(locale: Locale, page: PageKey, name: (page: PageKey) => string) {
  const trail: { name: string; url: string }[] = [];
  for (let key: PageKey | undefined = page; key; key = (PAGES[key] as { parent?: PageKey }).parent) {
    trail.unshift({ name: name(key), url: absoluteUrl(locale, PAGES[key].path) });
  }
  return trail;
}
