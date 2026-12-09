import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { type Catalog, mergeCatalogs, parseAreaPath } from "./catalogs";
import { LOCALE_COOKIE, type UiLocale, resolveUiLocale } from "./locale";

/**
 * Todo `messages/<area>/<locale>.json`, empacotado no build. Arquivo de área novo não precisa
 * ser registrado. `require.context` é do webpack: confira o bundler (ver references/i18n.md).
 */
const areaFiles = require.context("../messages", true, /^\.\/[a-z0-9-]+\/[A-Za-z-]+\.json$/);

function areaCatalogs(locale: UiLocale): Record<string, Catalog> {
  const areas: Record<string, Catalog> = {};
  for (const path of areaFiles.keys()) {
    const parsed = parseAreaPath(path);
    if (parsed?.locale === locale) areas[parsed.area] = areaFiles(path) as Catalog;
  }
  return areas;
}

/**
 * Painel: idioma por usuário, sem prefixo na rota. O cookie é gravado no login e no seletor;
 * antes de qualquer escolha, decide o Accept-Language.
 */
export default getRequestConfig(async () => {
  const locale = resolveUiLocale((await cookies()).get(LOCALE_COOKIE)?.value, (await headers()).get("accept-language"));
  const base = (await import(`../messages/${locale}.json`)).default as Catalog;
  return { locale, messages: mergeCatalogs(base, areaCatalogs(locale)) };
});
