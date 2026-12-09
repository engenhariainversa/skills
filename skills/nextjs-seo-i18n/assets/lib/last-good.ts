/**
 * Chamada a uma API externa (backend, CMS) que nunca deixa a queda dela virar página quebrada.
 *
 * O ISR não protege sozinho: depois de `revalidatePath`/`revalidateTag` a página é refeita em
 * primeiro plano na próxima requisição, e um erro aí vira 500 (o `error.tsx` não entra e a
 * versão antiga não é servida). Só a revalidação por tempo, em segundo plano, guarda a anterior.
 *
 * Regra: o erro não sobe no render. Serve a última resposta boa da mesma chamada (por processo,
 * LRU limitado); sem ela, o `fallback` (estado vazio).
 */
type Env = Record<string, string | undefined>;

const MAX_ENTRIES = 500;
const memory = new Map<string, unknown>();

export function resetLastGood(): void {
  memory.clear();
}

function isBuildPhase(env: Env): boolean {
  return env.NEXT_PHASE === "phase-production-build";
}

/**
 * - sucesso: guarda e devolve;
 * - erro com resposta boa anterior para `key`: devolve a anterior;
 * - erro sem anterior: `fallback`. Com `strict`, sobe o erro em produção (um item nunca visto
 *   vira 500 em vez de um 404 que o ISR guardaria). No `next build` nunca sobe: API fora não
 *   quebra o build.
 *
 * `key` identifica a chamada inteira (`posts:pt-BR:page=1`), não só o recurso.
 */
export async function withLastGood<T>(
  key: string,
  run: () => Promise<T>,
  fallback: T,
  options: { strict?: boolean; env?: Env } = {},
): Promise<T> {
  const env = options.env ?? process.env;
  try {
    const result = await run();
    if (memory.has(key)) memory.delete(key); // reinsere no fim: LRU pela ordem do Map
    else if (memory.size >= MAX_ENTRIES) memory.delete(memory.keys().next().value as string);
    memory.set(key, result);
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (memory.has(key)) {
      console.warn(`[api] indisponível (${message}); servindo a última resposta boa de ${key}`);
      return memory.get(key) as T;
    }
    if (options.strict && !isBuildPhase(env)) throw error;
    console.warn(`[api] indisponível (${message}); seguindo com o fallback em ${key}`);
    return fallback;
  }
}
