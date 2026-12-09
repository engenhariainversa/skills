import createMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";

// Fica na raiz do app (apps/<landing>/middleware.ts; no Next 16, proxy.ts).
export default createMiddleware(routing);

// Rotas de API e arquivos (sitemap.xml, rss.xml, llms.txt, og.png) não são páginas localizadas.
export const config = { matcher: ["/((?!api/|_next|.*\\..*).*)"] };
