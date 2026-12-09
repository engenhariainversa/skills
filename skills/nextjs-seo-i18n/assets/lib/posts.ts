import { routing } from "@/i18n/routing";
import { withLastGood } from "./last-good";
import { absoluteUrl } from "./seo";

/**
 * Exemplo de conteúdo dinâmico vindo do backend (posts, produtos, perfis). Troque pelo cliente
 * real. Todo fetch leva a tag: a rota /api/revalidate derruba listagens, feeds e sitemaps de uma vez.
 */
export const POSTS_TAG = "posts";
export const POSTS_REVALIDATE_SECONDS = 300;

export type Post = {
  slug: string;
  locale: string;
  title: string;
  excerpt: string;
  publishedAt: string;
  /** Muda só quando o conteúdo muda: é o lastmod do sitemap e o dateModified do JSON-LD. */
  updatedAt: string;
  tags: string[];
  /** Mesma matéria em outros idiomas (slug pode mudar por idioma). */
  translations: { locale: string; slug: string }[];
};

const API_URL = (process.env.API_INTERNAL_URL ?? "http://localhost:4000").replace(/\/+$/, "");

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    next: { revalidate: POSTS_REVALIDATE_SECONDS, tags: [POSTS_TAG] },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${path}`);
  return (await res.json()) as T;
}

/** Todos os posts publicados de um idioma, mais novo primeiro. API fora → última resposta boa. */
export function allPosts(locale: string): Promise<Post[]> {
  return withLastGood(`posts:${locale}`, () => getJson<Post[]>(`/public/posts?locale=${encodeURIComponent(locale)}`), []);
}

export function postPath(slug: string): string {
  return `/blog/${slug}`;
}

/** Canonical e hreflang de um post: ele, as traduções e `x-default` quando o idioma padrão existe. */
export function postAlternates(post: Post): { canonical: string; languages: Record<string, string> } {
  const versions = [{ locale: post.locale, slug: post.slug }, ...post.translations];
  const languages: Record<string, string> = Object.fromEntries(versions.map((v) => [v.locale, absoluteUrl(v.locale, postPath(v.slug))]));
  if (languages[routing.defaultLocale]) languages["x-default"] = languages[routing.defaultLocale]!;
  return { canonical: absoluteUrl(post.locale, postPath(post.slug)), languages };
}
