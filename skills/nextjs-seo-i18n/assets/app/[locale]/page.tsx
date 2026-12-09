import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { JsonLd } from "@/components/json-ld";
import { routing } from "@/i18n/routing";
import { FAQ_ITEMS } from "@/lib/faq";
import { faqNode, graph, organizationNode, webPageNode, websiteNode } from "@/lib/jsonld";
import { type Locale, PAGES, absoluteUrl, pageMetadata } from "@/lib/seo";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = (await params).locale as Locale;
  const t = await getTranslations({ locale, namespace: "meta.home" });
  return pageMetadata(locale, "home", t("title"), t("description"));
}

export default async function Home({ params }: Props) {
  const locale = (await params).locale as Locale;
  setRequestLocale(locale); // sem isto a página vira dinâmica
  const t = await getTranslations();
  const url = absoluteUrl(locale, PAGES.home.path);
  const org = t("org.description");
  const faq = FAQ_ITEMS.map((k) => ({ q: t(`faq.items.${k}.q`), a: t(`faq.items.${k}.a`) }));

  return (
    <>
      <JsonLd
        data={graph(
          organizationNode(org),
          websiteNode(org, routing.locales),
          webPageNode(url, t("meta.home.title"), t("meta.home.description"), locale),
          faqNode(url, faq),
        )}
      />
      <main>
        {/* Um único <h1> por página; o resto começa em <h2>. */}
        <h1>{t("hero.title")}</h1>
        <p>{t("hero.lede")}</p>
        <section>
          <h2>{t("faq.title")}</h2>
          {/* <details> mantém a resposta no HTML mesmo fechada: o crawler lê e bate com o FAQPage. */}
          {faq.map(({ q, a }) => (
            <details key={q}>
              <summary>{q}</summary>
              <p>{a}</p>
            </details>
          ))}
        </section>
      </main>
    </>
  );
}
