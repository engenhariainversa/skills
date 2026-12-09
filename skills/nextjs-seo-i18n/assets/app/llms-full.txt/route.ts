import { llmsFull } from "@/lib/llms";

export const revalidate = 300;

/** /llms-full.txt: o guia inteiro num arquivo só, para o agente ler de uma vez. */
export async function GET() {
  return new Response(await llmsFull(), {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300, s-maxage=300" },
  });
}
