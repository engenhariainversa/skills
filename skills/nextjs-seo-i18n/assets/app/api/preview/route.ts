import { cookies, draftMode } from "next/headers";
import { redirect } from "next/navigation";
import { PREVIEW_COOKIE, PREVIEW_MAX_AGE } from "@/lib/site-content";

/**
 * Aberto pelo CMS: `/api/preview?token=<jwt curto>&path=/precos`. Liga o draft mode e guarda o
 * token num cookie httpOnly; a página pede o rascunho ao backend, que valida o token.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  if (!token) return new Response("Token de prévia ausente.", { status: 400 });
  (await draftMode()).enable();
  (await cookies()).set(PREVIEW_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: PREVIEW_MAX_AGE,
    path: "/",
  });
  // Só caminho interno: `//outro.site`, `/\outro.site` ou URL absoluta viram open redirect.
  const path = url.searchParams.get("path") ?? "/";
  redirect(/^\/(?![/\\])/.test(path) ? path : "/");
}
