/** XML de sitemap, sitemap index e RSS para route handlers. Sem dependência. */

export type SitemapEntry = {
  url: string;
  /** Data real da última mudança do conteúdo (ISO). Sem ela, omita: lastmod falso ensina o buscador a ignorar. */
  lastModified?: string;
  /** hreflang → URL absoluta, incluindo a própria e `x-default`. */
  alternates?: Record<string, string>;
};

export type RssItem = { title: string; url: string; description: string; publishedAt: string; categories?: string[] };

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Caracteres de controle não são permitidos em XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/** `<urlset>` com `xhtml:link` por idioma. */
export function sitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map((e) =>
    [
      "<url>",
      `<loc>${escapeXml(e.url)}</loc>`,
      ...(e.lastModified ? [`<lastmod>${escapeXml(e.lastModified)}</lastmod>`] : []),
      ...Object.entries(e.alternates ?? {}).map(
        ([lang, href]) => `<xhtml:link rel="alternate" hreflang="${escapeXml(lang)}" href="${escapeXml(href)}"/>`,
      ),
      "</url>",
    ].join(""),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...urls,
    "</urlset>",
  ].join("\n");
}

/** `<sitemapindex>`: um item por sitemap, com o lastmod mais recente dele. */
export function sitemapIndexXml(entries: { url: string; lastModified?: string }[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map((e) => `<sitemap><loc>${escapeXml(e.url)}</loc>${e.lastModified ? `<lastmod>${escapeXml(e.lastModified)}</lastmod>` : ""}</sitemap>`),
    "</sitemapindex>",
  ].join("\n");
}

export function latest(dates: (string | undefined)[]): string | undefined {
  return dates.reduce<string | undefined>((max, d) => (d && (!max || d > max) ? d : max), undefined);
}

/** RSS 2.0, na ordem dada (mais novo primeiro). */
export function rssXml(channel: { title: string; description: string; link: string; feedUrl: string; language: string }, items: RssItem[]): string {
  const tag = (name: string, value: string) => `<${name}>${escapeXml(value)}</${name}>`;
  const lastBuild = latest(items.map((i) => i.publishedAt));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "<channel>",
    tag("title", channel.title),
    tag("link", channel.link),
    tag("description", channel.description),
    tag("language", channel.language),
    ...(lastBuild ? [tag("lastBuildDate", new Date(lastBuild).toUTCString())] : []),
    `<atom:link href="${escapeXml(channel.feedUrl)}" rel="self" type="application/rss+xml"/>`,
    ...items.map((i) =>
      [
        "<item>",
        tag("title", i.title),
        tag("link", i.url),
        `<guid isPermaLink="true">${escapeXml(i.url)}</guid>`,
        tag("description", i.description),
        tag("pubDate", new Date(i.publishedAt).toUTCString()),
        ...(i.categories ?? []).map((c) => tag("category", c)),
        "</item>",
      ].join(""),
    ),
    "</channel>",
    "</rss>",
  ].join("\n");
}
