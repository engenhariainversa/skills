import { type JsonLdGraph, serializeJsonLd } from "@/lib/jsonld";

/** Dado estruturado no HTML do servidor (nunca injetado por tag manager). */
export function JsonLd({ data }: { data: JsonLdGraph }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
