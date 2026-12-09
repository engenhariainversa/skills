import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { type Catalog, mergeCatalogs, parseAreaPath } from "@/i18n/catalogs";
import { DEFAULT_UI_LOCALE, UI_LOCALES } from "@/i18n/locale";

/**
 * Catálogos do painel: `messages/<locale>.json` (base) + `messages/<area>/<locale>.json`, lidos
 * do disco: o mesmo conjunto que i18n/request.ts empacota. Na landing (sem áreas), copie também
 * i18n/catalogs.ts e use `routing.locales`/`routing.defaultLocale` em LOCALES/DEFAULT.
 */
const MESSAGES = join(__dirname, "..", "messages");
const LOCALES = UI_LOCALES;
const DEFAULT = DEFAULT_UI_LOCALE;

const read = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Catalog;

/** Todo caminho de chave folha: "nav.expand". */
function keys(obj: Catalog, prefix = ""): string[] {
  return Object.entries(obj)
    .flatMap(([k, v]) => (typeof v === "object" && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]))
    .sort();
}

function leaves(obj: Catalog, prefix = ""): [string, string][] {
  return Object.entries(obj).flatMap(([k, v]): [string, string][] =>
    typeof v === "string" ? [[`${prefix}${k}`, v]] : Array.isArray(v) ? [] : leaves(v, `${prefix}${k}.`),
  );
}

function areasOnDisk(): Record<string, Record<string, Catalog>> {
  const areas: Record<string, Record<string, Catalog>> = {};
  for (const area of readdirSync(MESSAGES).filter((n) => statSync(join(MESSAGES, n)).isDirectory())) {
    areas[area] = {};
    for (const file of readdirSync(join(MESSAGES, area))) {
      const parsed = parseAreaPath(`./${area}/${file}`);
      if (parsed) areas[area]![parsed.locale] = read(join(MESSAGES, area, file));
    }
  }
  return areas;
}

const areas = areasOnDisk();

function merged(locale: string): Catalog {
  const forLocale = Object.fromEntries(Object.entries(areas).map(([area, byLocale]) => [area, byLocale[locale] ?? {}]));
  return mergeCatalogs(read(join(MESSAGES, `${locale}.json`)), forLocale);
}

describe("mergeCatalogs", () => {
  it("junta namespaces e chaves novas sem mexer no base", () => {
    const base = { common: { save: "Salvar" } };
    expect(mergeCatalogs(base, { a: { common: { undo: "Desfazer" } }, b: { audit: { title: "Auditoria" } } })).toEqual({
      common: { save: "Salvar", undo: "Desfazer" },
      audit: { title: "Auditoria" },
    });
    expect(base).toEqual({ common: { save: "Salvar" } });
  });

  it("chave definida duas vezes é erro", () => {
    expect(() => mergeCatalogs({ common: { save: "Salvar" } }, { a: { common: { save: "Guardar" } } })).toThrow(
      'catalog key "common.save" from area "a" is already defined',
    );
  });
});

describe("catálogos", () => {
  it("todo idioma tem o base", () => {
    for (const locale of LOCALES) expect(existsSync(join(MESSAGES, `${locale}.json`)), locale).toBe(true);
  });

  it("toda área tem todos os idiomas, com as mesmas chaves", () => {
    for (const [area, byLocale] of Object.entries(areas)) {
      expect(Object.keys(byLocale).sort(), area).toEqual([...LOCALES].sort());
      for (const locale of LOCALES) expect(keys(byLocale[locale]!), `${area}/${locale}`).toEqual(keys(byLocale[DEFAULT]!));
    }
  });

  it.each(LOCALES)("%s: mescla sem chave repetida e com as mesmas chaves do idioma padrão", (locale) => {
    expect(keys(merged(locale))).toEqual(keys(merged(DEFAULT)));
  });

  /**
   * O next-intl formata com ICU: `<nome>` é tag de rich text e `{` abre argumento. Texto como
   * `Acrescente <link rel="canonical">` é sintaxe inválida e a tela mostra a chave. O erro de
   * sintaxe chega como INVALID_MESSAGE; valores ausentes (FORMATTING_ERROR) são esperados aqui,
   * porque não passamos valores. Mensagens com valores têm teste próprio com os valores reais.
   */
  it.each(LOCALES)("%s: toda mensagem é ICU válido", (locale) => {
    const messages = merged(locale);
    const invalid: string[] = [];
    const t = createTranslator({
      locale,
      messages: messages as never,
      onError: (e) => {
        if (e.code === "INVALID_MESSAGE") invalid.push(e.message);
      },
    });
    for (const [key] of leaves(messages)) (t as unknown as (k: string) => string)(key);
    expect(invalid).toEqual([]);
  });
});
