import { llmsIndex } from "@/lib/llms";

export const revalidate = 300;

/** /llms.txt (llmstxt.org): índice curto em Markdown. */
export async function GET() {
  return new Response(await llmsIndex(), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300, s-maxage=300" },
  });
}
