import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { allPosts, postPath } from "@/lib/posts";
import { SITE_URL, absoluteUrl } from "@/lib/seo";
import { rssXml } from "@/lib/xml";

export const revalidate = 300;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/** RSS 2.0 de um idioma: /feeds/pt-BR/rss.xml. Anuncie com `alternates.types` no layout do blog. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return new Response(null, { status: 404 });
  const t = await getTranslations({ locale, namespace: "blog" });
  const posts = (await allPosts(locale)).slice(0, 30);
  const xml = rssXml(
    { title: t("title"), description: t("description"), link: absoluteUrl(locale, "/blog"), feedUrl: `${SITE_URL}/feeds/${locale}/rss.xml`, language: locale },
    posts.map((p) => ({ title: p.title, url: absoluteUrl(locale, postPath(p.slug)), description: p.excerpt, publishedAt: p.publishedAt, categories: p.tags })),
  );
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
