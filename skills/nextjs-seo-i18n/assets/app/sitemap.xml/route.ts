import { routing } from "@/i18n/routing";
import { allPosts } from "@/lib/posts";
import { PAGES, SITE_URL } from "@/lib/seo";
import { latest, sitemapIndexXml } from "@/lib/xml";

export const revalidate = 300;

/**
 * Sitemap index: um sitemap por idioma. O lastmod de cada um é a mudança mais recente dele
 * (páginas fixas pelo `PAGES[*].updated`, conteúdo pelo `updatedAt` da API).
 */
export async function GET() {
  const pagesUpdated = latest(Object.values(PAGES).map((p) => p.updated));
  const entries = await Promise.all(
    routing.locales.map(async (locale) => {
      const posts = await allPosts(locale);
      return { url: `${SITE_URL}/sitemaps/${locale}/sitemap.xml`, lastModified: latest([pagesUpdated, ...posts.map((p) => p.updatedAt)]) };
    }),
  );
  return new Response(sitemapIndexXml(entries), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
