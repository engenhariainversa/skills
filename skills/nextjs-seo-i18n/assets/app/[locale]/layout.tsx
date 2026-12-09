import "../globals.css";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { SITE_URL } from "@/lib/seo";

type Props = { children: React.ReactNode; params: Promise<{ locale: string }> };

/** Todo idioma pré-renderizado no build. */
export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

/** Cada página define título, descrição e alternates; aqui só a base das URLs relativas. */
export const metadata: Metadata = { metadataBase: new URL(SITE_URL) };

/** Layout raiz da landing (não há app/layout.tsx): o <html lang> sai certo por idioma. */
export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <html lang={locale}>
      <body>
        {/* O Link do next-intl é client e lê o idioma daqui. Sem o provider o build quebra com Error vazio. */}
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
