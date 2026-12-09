/**
 * Chaves do FAQ no catálogo (`faq.items.<chave>.q|a`). A mesma lista alimenta o HTML, o
 * FAQPage do JSON-LD e o teste do HTML pré-renderizado. (Fora do page.tsx: página só exporta
 * o que o Next conhece.)
 */
export const FAQ_ITEMS = ["what", "price", "cancel"] as const;
