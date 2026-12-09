import { defineRouting } from "next-intl/routing";

/** O idioma padrão mora na raiz; os outros ganham prefixo (/en, /es). */
export const routing = defineRouting({
  locales: ["pt-BR", "en", "es"],
  defaultLocale: "pt-BR",
  localePrefix: "as-needed",
});
