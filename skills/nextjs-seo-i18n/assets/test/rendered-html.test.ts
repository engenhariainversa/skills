import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { routing } from "@/i18n/routing";
import { FAQ_ITEMS } from "@/lib/faq";
import { validateJsonLdGraph, type JsonLdGraph } from "@/lib/jsonld";
import { type Locale, type PageKey, PAGES, absoluteUrl } from "@/lib/seo";
import ptBR from "@/messages/pt-BR.json";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

/**
 * Lê o HTML que o `next build` pré-renderizou (os mesmos bytes que o crawler recebe) e confere,
 * sem rodar JavaScript: texto principal, um único <h1>, metadata do head e JSON-LD, por
 * idioma × página. Fica em `rendered/html.test.ts`, fora do `pnpm test` comum.
 */
const CATALOGS = { "pt-BR": ptBR, en, es } as const;
type Catalog = (typeof CATALOGS)[Locale];

/** Texto que cada página tem que ter no HTML. Página nova em PAGES entra aqui (o tipo obriga). */
const MAIN_TEXT: Record<PageKey, (c: Catalog) => string[]> = {
  home: (c) => [c.hero.title, c.hero.lede, ...FAQ_ITEMS.map((i) => c.faq.items[i].a)],
  pricing: (c) => [c.pricing.title, c.pricing.lede],
  terms: (c) => [c.terms.title, c.terms.lede],
};
const H1: Record<PageKey, (c: Catalog) => string> = { home: (c) => c.hero.title, pricing: (c) => c.pricing.title, terms: (c) => c.terms.title };

/** O idioma padrão também é gerado como `<locale>.html` (o middleware reescreve a raiz). */
const APP = new URL("../.next/server/app/", import.meta.url);
const file = (locale: Locale, page: PageKey) => new URL(`${locale}${PAGES[page].path === "/" ? "" : PAGES[page].path}.html`, APP);

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Só o texto visível: todo <script> sai (o payload RSC repete o texto e mascararia a falha). */
function visibleText(html: string) {
  const body = html.slice(Math.max(0, html.indexOf("<body")));
  return decode(body.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
}

const attr = (html: string, pattern: RegExp) => {
  const m = html.match(pattern);
  return m ? decode(m[1]!) : undefined;
};

const cases = routing.locales.flatMap((locale) => (Object.keys(PAGES) as PageKey[]).map((page) => [locale, page] as const));

describe("HTML pré-renderizado", () => {
  describe.each(cases)("%s %s", (locale, page) => {
    const c = CATALOGS[locale];
    const html = existsSync(file(locale, page)) ? readFileSync(file(locale, page), "utf8") : "";

    it("foi pré-renderizado", () => {
      expect(html, "rodou o next build? a página é estática (setRequestLocale)?").not.toBe("");
      expect(html).toContain(`<html lang="${locale}"`);
    });

    it("tem o texto principal sem JavaScript e um único <h1>", () => {
      const h1s = html.match(/<h1[\s>]/g) ?? [];
      expect(h1s).toHaveLength(1);
      expect(visibleText(attr(html, /(<h1[\s\S]*?<\/h1>)/) ?? "").trim()).toBe(H1[page](c));
      const text = visibleText(html);
      for (const expected of MAIN_TEXT[page](c)) expect(text).toContain(expected);
    });

    it("tem title, description, canonical, hreflang e OG no head", () => {
      const head = html.slice(0, html.indexOf("</head>"));
      const meta = c.meta[page];
      const url = absoluteUrl(locale, PAGES[page].path);
      expect(attr(head, /<title>([^<]*)<\/title>/)).toBe(meta.title);
      expect(attr(head, /<meta name="description" content="([^"]*)"/)).toBe(meta.description);
      expect(attr(head, /<link rel="canonical" href="([^"]*)"/)).toBe(url);
      for (const l of [...routing.locales, "x-default"] as const) {
        const target = absoluteUrl(l === "x-default" ? routing.defaultLocale : l, PAGES[page].path);
        expect(head).toContain(`<link rel="alternate" hrefLang="${l}" href="${target}"/>`);
      }
      expect(attr(head, /<meta property="og:url" content="([^"]*)"/)).toBe(url);
      expect(attr(head, /<meta property="og:image" content="([^"]*)"/)).toMatch(/\/og\.png$/);
    });

    it("tem um único JSON-LD, válido", () => {
      const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
      expect(scripts).toHaveLength(1);
      const data = JSON.parse(scripts[0]![1]!) as JsonLdGraph;
      expect(validateJsonLdGraph(data)).toEqual([]);
      const types = data["@graph"].map((n) => n["@type"]);
      expect(types).toEqual(expect.arrayContaining(["Organization", "WebSite", "WebPage"]));
      expect(data["@graph"].find((n) => n["@type"] === "Organization")?.description).toBe(c.org.description);
    });
  });
});
