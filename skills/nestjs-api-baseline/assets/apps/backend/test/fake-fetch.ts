/**
 * `fetch` que responde de uma fila, em ordem, e grava cada chamada. Sem rede. Injete no adapter
 * do provedor (o adapter recebe `fetch` no construtor/factory, nunca usa o global direto).
 * Fila vazia lança: chamada inesperada aparece como erro, não como timeout.
 */
export function fakeFetch(responses: { status: number; body: unknown; headers?: Record<string, string> }[]) {
  const calls: { url: string; method: string; headers: Headers; body: unknown }[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? safeJson(init.body) : undefined;
    calls.push({ url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body });
    const next = responses.shift();
    if (!next) throw new Error(`fakeFetch: chamada inesperada para ${String(input)}`);
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json', ...(next.headers ?? {}) },
    });
  }) as typeof fetch;
  return { fn, calls };
}

/** Rede fora: para testar o caminho de "provedor indisponível" (503 + Retry-After). */
export function failingFetch(error: Error = new TypeError('fetch failed')): typeof fetch {
  return (async () => {
    throw error;
  }) as typeof fetch;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
