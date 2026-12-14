# Arquitetura do app: MVVM por feature

Destilado de um app Expo em produção (chat com streaming, notificações, sessão com PIN e biometria). Leia quando for criar a primeira feature ou desviar do template.

## Pastas

```
app/                          rotas do expo-router; finas: cada arquivo renderiza a view de uma feature
  _layout.tsx                 ThemeProvider, Stack, redirect por fase da sessão, AppState → sinais
  index.tsx                   entrada (login)
  (tabs)/_layout.tsx          as abas
  <recurso>/[id].tsx          rotas de detalhe = alvos de deep link (<scheme>://<recurso>/<id>)
src/features/<feature>/
  model/                      funções puras e tipos (formatar, filtrar, mapear) — Node puro
  viewmodel/                  createXStore(deps) (zustand) + useXStore (singleton com deps reais)
  view/                       telas e componentes da feature
src/services/
  api/                        config, transport (fetch | mock), client, errors, mock
  storage.ts                  MMKV + StateStorage para `persist` do zustand (conta e aparelho)
  vault.ts                    SecureStore com conjunto fechado de chaves
  signal.ts                   pub/sub sem payload (sessionEnded, appForeground)
src/ui/                       Screen, Button, Field, Sheet... (NativeWind); ThemeProvider e theme-preference (escuro | claro | sistema, padrão escuro)
src/theme/tokens.ts           paleta em variáveis CSS, claro e escuro
test/                         setups do Jest, fakes de módulos nativos, helpers
```

## Regras que seguram a arquitetura

1. **Views nunca chamam a API.** Leem a store (`useXStore(selector)`) e disparam ações dela.
2. **Model, viewmodel e services não importam `react-native` nem `expo-router`.** O projeto `logic` do Jest mocka os dois para lançar erro: a regra é verificada, não combinada. O que depende de plataforma (AppState, Linking) fica na view e vira sinal (`appForeground.emit()`).
3. **Factory + singleton**: `createXStore({ api, session })` é testável com o `MockTransport`; `useXStore.ts` só liga as deps reais. Deps entre stores por função (`session: () => useSessionStore.getState()`), não por import circular.
4. **Toda store com dado do usuário assina `sessionEnded`** e se zera; e usa um contador de geração para descartar respostas que chegaram depois do logout ou de um request mais novo.
5. **Estado vindo do servidor entra por um caminho só.** Ex.: num chat, a mensagem aparece quando o evento do socket chega, nunca com append local no envio; evita duplicata e divergência.
6. **Toda resposta é validada com zod** do contrato compartilhado. Resposta fora do contrato vira `ApiError(502, 'BAD_RESPONSE')`, nunca um `SyntaxError` com HTML de portal cativo na tela.
7. **Textos visíveis em pt-BR; código, comentários e commits como o resto do repo.**
8. **Layout só com NativeWind** (`className` + tokens `app-*`); sem `StyleSheet`, hex ou lib de componentes. Contrato completo na SKILL.md, passo 3.
9. **Estado só em zustand, persistência só em MMKV** (via `persist`) ou no `vault` quando é segredo. `useState` fica restrito ao efêmero de um componente. Tabela na SKILL.md, passo 4.

## Modo mock

`EXPO_PUBLIC_API_MODE=mock` (padrão quando a variável falta) troca o `FetchTransport` por um servidor em memória que responde o mesmo contrato (URLs, status, corpos, eventos de socket). Serve para: rodar no simulador sem backend, demo, e todos os testes de store/tela. Controles que só existem no mock (ex.: "simular aprovação") ficam num objeto `mockControls` que é `null` em `http`.

## Persistência

| O quê | Onde |
|---|---|
| Tokens, chaves, qualquer segredo | `expo-secure-store` via `vault` (Keychain/Keystore, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) |
| Preferências, cache de listas, rascunhos | MMKV via `persist` do zustand (`createJSONStorage(() => mmkvStateStorage)`) |
| Preferência do aparelho que sobrevive ao logout (tema) | MMKV separado: `createJSONStorage(() => deviceStateStorage)` |
| Escritas frequentes (streaming) | throttle da escrita no MMKV + flush quando o app vai para background |
| Ações feitas sem rede, para enviar depois | fila offline-first em MMKV (abaixo) |

### Fila offline-first

Para o que a pessoa conclui sem rede e não pode se perder (registro de campo, checklist, treino): a ação vai para
uma fila persistida em MMKV e é reenviada quando a rede volta (sinal `appForeground`, reconexão, ou botão "tentar
de novo").

- **Id gerado no app** (`crypto.randomUUID()` ou `expo-crypto`) é a **chave de idempotência** no backend: a mutation
  de criação aceita o id e, se já existe, devolve o mesmo registro. Reenviar depois de uma resposta perdida não
  duplica nada. Item com várias mutations repete todas; cada uma precisa ser idempotente.
- Cada item guarda `attempts` e `lastError` (o que mostrar na tela) e `rejected`.
- **Erro de rede** para a passada e mantém a ordem; os próximos esperam. **Recusa definitiva** do servidor
  (validação, permissão, inexistente) marca `rejected: true`, a fila segue para o próximo, e a pessoa **descarta**
  o item na tela (nunca some sozinho).
- `flush()` single-flight: chamado durante um envio, agenda mais uma passada em vez de rodar em paralelo.
- Assina `sessionEnded` e zera (regra 4).

```ts
// src/features/sync/viewmodel/createSyncQueueStore.ts
import { create } from 'zustand';
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware';
import { sessionEnded } from '@/services/signal';

export type Pending<T> = T & { id: string; attempts: number; lastError: string | null; rejected: boolean };

export function createSyncQueueStore<T>(deps: {
  send: (item: Pending<T>) => Promise<void>; // as mutations idempotentes, em ordem
  isRejection: (err: unknown) => boolean;     // 4xx de domínio: não adianta tentar de novo
  storage: StateStorage;
}) {
  let inFlight: Promise<void> | null = null;
  let rerun = false;

  const store = create<{ items: Pending<T>[]; flushing: boolean; enqueue(i: T & { id: string }): void; flush(): Promise<void>; discard(id: string): void; reset(): void }>()(
    persist(
      (set, get) => ({
        items: [],
        flushing: false,
        enqueue(item) {
          if (get().items.some((i) => i.id === item.id)) return;
          set({ items: [...get().items, { ...item, attempts: 0, lastError: null, rejected: false }] });
          void get().flush();
        },
        flush() {
          if (inFlight) { rerun = true; return inFlight; }
          inFlight = (async () => { do { rerun = false; await run(); } while (rerun); })().finally(() => { inFlight = null; });
          return inFlight;
        },
        discard: (id) => set({ items: get().items.filter((i) => i.id !== id) }),
        reset: () => set({ items: [], flushing: false }),
      }),
      { name: 'sync-queue', storage: createJSONStorage(() => deps.storage), partialize: (s) => ({ items: s.items }) },
    ),
  );

  const patch = (id: string, changes: Partial<Pending<T>>) =>
    store.setState({ items: store.getState().items.map((i) => (i.id === id ? { ...i, ...changes } : i)) });

  async function run() {
    const pending = store.getState().items.filter((i) => !i.rejected);
    if (!pending.length) return;
    store.setState({ flushing: true });
    try {
      for (const item of pending) {
        try {
          await deps.send(item);
          store.getState().discard(item.id);
        } catch (err) {
          const lastError = err instanceof Error ? err.message : String(err);
          const rejected = deps.isRejection(err);
          patch(item.id, { attempts: item.attempts + 1, lastError, rejected });
          if (!rejected) break; // sem rede: os seguintes esperam, na mesma ordem
        }
      }
    } finally {
      store.setState({ flushing: false });
    }
  }

  sessionEnded.subscribe(() => store.getState().reset());
  return store;
}
```

Teste em `logic` com o `MockTransport`: enfileirar offline, voltar a rede e conferir um registro só no servidor;
recusa marca `rejected` e não bloqueia o próximo; `flush` concorrente não envia duas vezes.

## Auth: do simples ao forte

- **Login padrão**: "Continuar com Google" pelo SDK nativo (`@react-native-google-signin/google-signin`, client ids iOS/Android no console, `webClientId` para receber o id_token) → `signInWithGoogleIdToken(idToken, nonce, deviceToken)`. A resposta é o `LoginResult` da API: sessão pronta, ou `mfa` → tela de código (`verifyMfaCode` com "confiar neste aparelho"). O `trustedDeviceToken` vai para o `vault` (SecureStore, chave própria) e **não** sai no logout: é do aparelho. "Entrar com e-mail" (só código) fica como segunda opção enquanto a API tiver `APP_EMAIL_LOGIN`. Apple: obrigatório na App Store quando há login de terceiros, pela porta `IdentityVerifier` da API. No web (`m.`), o SDK nativo não existe: `*.web.ts` manda para o fluxo de redirect do Google do app web.
- O app mobile é sempre da população `app`: nenhuma tela de staff no app da loja; a equipe usa o CMS/admin web.
- **Padrão do template**: login → access token (memória, curto) + refresh token (SecureStore, rotativo). 401 `TOKEN_EXPIRED` → uma renovação single-flight → uma nova tentativa. Refresh recusado (401/403) → logout; falha de rede → mantém a sessão (pode ser offline).
- **Mais forte (quando o app autoriza ações sensíveis)**: chave do aparelho gerada no Secure Enclave/Keystore, cada request assinado com prova DPoP (inclui hash do token e horário corrigido pelo `Date` do servidor), cadastro do aparelho aprovado na web, PIN verificado no servidor (nunca localmente; errar 3× bloqueia, mais erros revogam o aparelho) e biometria como atalho para desembrulhar o segredo do PIN. Só vale o custo se roubar o token tiver consequência grave.
- **Versão mínima**: mande `X-App-Version: <plataforma>/<versão>+<build>` e deixe o backend responder `426` para builds antigos que quebrariam o contrato.

## Testes

- `logic` (`*.test.ts`): Node puro, rápido; stores contra o `MockTransport`, fakes de MMKV/SecureStore.
- `ui` (`*.test.tsx`): jest-expo + Testing Library. Na RNTL 14 `render` e `fireEvent` são assíncronos: use `await`, senão a atualização da store sai fora do `act` e o console acusa.
- `testTimeout` global de 30 s: o primeiro render num worker transforma RN + NativeWind e passa de 5 s no CI.
- Um checklist manual curto no README do app para o que só aparelho físico testa (biometria, Keychain, push).
