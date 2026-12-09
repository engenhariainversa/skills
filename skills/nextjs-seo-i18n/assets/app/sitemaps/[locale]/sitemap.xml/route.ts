import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { allPosts, postAlternates } from "@/lib/posts";
import { PAGES, absoluteUrl, languageAlternates } from "@/lib/seo";
import { sitemapXml } from "@/lib/xml";

export const revalidate = 300;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/** Sitemap de um idioma: as páginas fixas e o conteúdo da API, cada URL com seu hreflang. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return new Response(null, { status: 404 });

  const pages = Object.values(PAGES).map((page) => ({
    url: absoluteUrl(locale, page.path),
    lastModified: page.updated,
    alternates: languageAlternates(page.path),
  }));
  const posts = (await allPosts(locale)).map((post) => {
    const { canonical, languages } = postAlternates(post);
    return { url: canonical, lastModified: post.updatedAt, alternates: languages };
  });
  return new Response(sitemapXml([...pages, ...posts]), { headers: { "Content-Type": "application/xml; charset=utf-8" } });
}
