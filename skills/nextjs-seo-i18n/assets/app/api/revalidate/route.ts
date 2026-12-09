import { revalidatePath, revalidateTag } from "next/cache";
import { isLandingKey } from "@/lib/secret";
import { POSTS_TAG } from "@/lib/posts";
import { SITE_CONTENT_TAG } from "@/lib/site-content";

/** Tags que o backend pode derrubar. Lista fechada: o chamador não inventa tag. */
const TAGS = new Set([SITE_CONTENT_TAG, POSTS_TAG]);

type Body = { tags?: unknown; paths?: unknown };

/**
 * Chamado pelo backend (rede interna, header `x-landing-key`) logo depois de publicar.
 * Corpo: `{ "tags": ["site-content"], "paths": ["/pt-BR/blog/meu-post"] }`. Os caminhos são
 * os da rota interna (com o segmento [locale], inclusive o idioma padrão).
 * Do lado do backend: timeout curto (5 s) e falha NÃO desfaz a publicação; o teto do cache
 * (revalidate) cobre.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isLandingKey(request.headers.get("x-landing-key"))) return Response.json({ ok: false }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as Body;
  const tags = Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === "string" && TAGS.has(t)) : [SITE_CONTENT_TAG];
  const paths = Array.isArray(body.paths) ? body.paths.filter((p): p is string => typeof p === "string" && /^\/(?!\/)[^\s?#]*$/.test(p)) : [];

  // Next 16: revalidateTag(tag, { expire: 0 }) para expirar na hora (a forma de 1 argumento foi descontinuada).
  for (const tag of tags) revalidateTag(tag);
  for (const path of paths) revalidatePath(path);
  return Response.json({ ok: true, tags, paths });
}
