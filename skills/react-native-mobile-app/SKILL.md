---
name: react-native-mobile-app
description: Cria um app React Native com Expo (SDK 57, RN 0.86) e expo-router, em TypeScript, num monorepo pnpm/Turborepo como apps/mobile - development build local (sem Expo Go nem EAS), NativeWind com os tokens da marca, MVVM por feature com zustand, MMKV para estado e SecureStore para tokens, client de API com transporte real ou mock, contrato zod compartilhado, refresh token single-flight, fila offline, Jest em dois projetos, o mesmo app na web e as armadilhas conhecidas. Release, OTA e lojas ficam na mobile-release; ícones e capturas na store-assets. Use sempre que o usuário falar em "app mobile", "React Native", "Expo", "app iOS/Android", "development build", "expo-router", "adicionar apps/mobile ao monorepo", "criar tela no app", "tema claro/escuro no app", "persistir no app", "push no app", "offline", "app na web/m.", ou quiser um app nativo consumindo a API do backend.
---

# App React Native (Expo) no monorepo

Referência viva: destilado de apps mobile em produção (chat com streaming, notificações, sessão com PIN/biometria) que rodam com Expo SDK 57. Esta skill destila a estrutura e as decisões; os templates em `assets/` foram instalados, tipados e testados (`tsc` limpo, Jest verde, `expo install --check` sem divergência); as três dependências de bundle exigidas pelo pnpm (`babel-preset-expo`, `@babel/plugin-transform-react-jsx`, `react-native-css-interop`) vêm de um app irmão no mesmo SDK, onde destravaram o bundle de release.

## Stack e por quê

| Peça | Escolha | Motivo |
|---|---|---|
| Framework | Expo SDK 57 (`expo ~57.0`), RN 0.86.3, React 19.2.3 | `expo prebuild` gera o nativo do config, módulos Expo mantidos, upgrades de SDK guiados |
| Execução | **Development build** local (`expo-dev-client` + `expo run`), nunca Expo Go | Qualquer módulo nativo (MMKV, crypto, mapas) quebra no Expo Go |
| Release | Build local num Mac + OTA self-hosted, sem EAS | Skill `mobile-release` |
| Navegação | `expo-router` (rotas por arquivo, `typedRoutes`) | Deep link de graça (`<scheme>://rota/<id>`), layouts aninhados |
| Estilo | **NativeWind v4 + Tailwind 3** (padrão de todo layout), cores em variáveis CSS | `bg-app-bg` troca claro/escuro sem `dark:` em toda tela |
| Estado | **zustand** (factory `createXStore(deps)` + singleton), único gerenciador | Store testável em Node puro com deps falsas |
| Persistência | **MMKV** (estado, via `persist`) + SecureStore (segredos) | MMKV é síncrono e rápido; token só no Keychain/Keystore |
| API | client sobre `Transport` (`FetchTransport` ou mock) + zod | App roda sem backend; resposta fora do contrato vira erro tratável |
| Testes | Jest com projetos `logic` e `ui` | Regra MVVM verificada: lógica não pode importar `react-native` |

## Passo a passo

### 1. Estrutura no monorepo

Copie `assets/app/` para `apps/mobile/` e `assets/packages/api-contract/` para `packages/api-contract/`. Troque os placeholders:

- `app.json`: `<Nome do App>`, `<slug>`, `<scheme>`, `<com.dominio.app>` (bundle id e package: definitivos, trocar depois é outro app na loja), `<APPLE_TEAM_ID>`. `version`, `ios.buildNumber` e `android.versionCode` sobem à mão a cada build de loja.
- `src/services/storage.ts`: `<app>` (id do MMKV); `test/*-setup.js`: `<scheme>`.
- Ícones e splash (`assets/icon.png`, `assets/android-icon-{foreground,background,monochrome}.png`, `assets/splash-icon.png`, `assets/favicon.png`): gerados do SVG da marca pela skill `store-assets`.
- URLs da API por ambiente: `scripts/profiles.mjs` da skill `mobile-release` (não há `eas.json`).

No monorepo (detalhes em `monorepo-setup` → `references/add-app-or-package.md`):

- **Uma versão de React no repo inteiro.** O RN fixa a versão exata; Next.js tem que usar a mesma. Na raiz: `"pnpm": { "overrides": { "react": "19.2.3", "react-dom": "19.2.3" } }`. Upgrade de SDK do Expo sobe o React de todos os apps.
- **O app mobile não entra em imagem Docker.** No Dockerfile do monorepo, copie `apps/mobile/package.json` no stage `deps` (o lockfile o referencia) e instale com `pnpm install --frozen-lockfile --filter "!mobile"`.
- **Metro**: `expo/metro-config` detecta a raiz do workspace sozinho; não mexa em `watchFolders`. Se o Metro não achar módulo ou aparecerem duas cópias de `react`, a saída é `node-linker=hoisted` no `.npmrc` da raiz.
- **Contrato**: `@repo/api-contract` (zod, compilado para `dist/`) é importado pelo backend para validar e pelo app para decodificar. Os scripts de release/OTA compilam os pacotes do workspace antes do bundle.
- **pnpm estrito**: o que o Metro/babel resolve por nome fica declarado no app: `babel-preset-expo`, `@babel/plugin-transform-react-jsx` e `react-native-css-interop` (já no template). Sem isso o Jest passa e o bundle de release quebra.

```bash
pnpm install                                    # na raiz (ou no container, veja references/build-and-release.md)
pnpm --filter @repo/api-contract build
pnpm --filter mobile typecheck && pnpm --filter mobile test
pnpm --filter mobile deps:check                 # expo install --check: manual, NÃO é gate de CI (muda com o dia)
```

Para instalar libs nativas use `npx expo install <lib>` (escolhe a versão compatível com o SDK), não `pnpm add` direto.

### 2. Arquitetura

MVVM por feature: `src/features/<feature>/{model,viewmodel,view}`, rotas finas em `app/`, serviços em `src/services/`. As regras (views não chamam API, viewmodels sem `react-native`, toda store se zera em `sessionEnded`, estado do servidor entra por um caminho só) e a tabela de persistência estão em `references/architecture.md`. Leia antes da primeira feature nova.

Login padrão de todo projeto: Google nativo + código por e-mail (MFA) quando a API pede, com aparelho confiável no SecureStore (`references/architecture.md`, seção de auth; contrato na skill `nestjs-api-baseline`). O template traz a feature `session` completa como modelo: `createSessionStore` (boot → `restore()` pelo refresh no SecureStore → `signedIn`/`signedOut`), `login-screen` e o redirect por fase em `app/_layout.tsx` (também esconde a splash quando a fase sai de `booting`).

### 3. Layout: NativeWind é o padrão

Toda tela e todo componente são escritos com `className` e utilitários do Tailwind. É assim que o app fica consistente e troca de tema sem esforço, e é o que os testes de UI esperam. O contrato de uma view:

- **Cores só pelos tokens `app-*`** (`bg-app-bg`, `bg-app-surface`, `text-app-text`, `text-app-text-muted`, `border-app-border`, `bg-app-primary`, `text-app-danger`, `text-app-success`). Eles são variáveis CSS que o `ThemeProvider` injeta por esquema, então nenhuma tela usa `dark:` nem hex. Cor nova: acrescente nos dois esquemas de `src/theme/tokens.ts` e em `keys` do `tailwind.config.js`.
- **Espaçamento, tipografia, borda, flex e sombra pelo Tailwind** (`px-6`, `gap-4`, `rounded-xl`, `text-2xl font-bold`, `flex-row items-center`, `shadow-md`). `StyleSheet.create` e `style={{...}}` não aparecem em views. Sombra/elevação inclusive: `shadow-*` do NativeWind vira `shadow*` no iOS e `elevation` no Android; no tema escuro a sombra some, por isso todo card leva também `border border-app-border`.
- **Onde `className` não chega** (`trackColor` do `Switch`, `tabBarStyle`, `screenOptions`, `ActivityIndicator`), leia a mesma paleta com `tokens[useSchemeName()]`.
- **Escuro é o padrão.** O tema é uma preferência `'dark' | 'light' | 'system'` (padrão `'dark'`) numa store zustand persistida no MMKV do aparelho (`src/ui/theme-preference.ts`): escuro é o padrão do produto, igual ao web; quem quer claro ou seguir o SO escolhe nas configurações com `useThemePreference()` (`{ preference, setPreference }`, opções na ordem Escuro, Claro, Sistema). `useSchemeName()` devolve o esquema efetivo ("sistema" resolvido por `useColorScheme()`); o `StatusBar` do `_layout` e as abas leem dele. MMKV é síncrono, então o primeiro frame já sai no tema salvo. A preferência mora em `deviceMmkv`, que o logout (`resetPersistedStores`) não apaga.
- **`colorScheme.set` recebe a preferência, não o esquema resolvido.** O do NativeWind chama `Appearance.setColorScheme`, que sobrepõe o `useColorScheme()`: `set('dark')` prende o app em escuro e só `set('system')` devolve o SO. Passar o esquema já resolvido congela o "sistema" no valor do momento.
- **`app.json` fica com `"userInterfaceStyle": "automatic"`**, mesmo com escuro por padrão. Com `"dark"` ou `"light"` fixo, iOS e Android travam a aparência do app e `useColorScheme()` nunca muda: a opção "sistema" deixa de funcionar. O padrão escuro vem da store, não do `app.json`; splash e `backgroundColor` em cor escura combinam com ele.
- **Peça repetida vira componente em `src/ui/`** (`Screen`, `Button`, `Field`, `Card`...), aceitando `className` para variação, em vez de duplicar classes entre telas.
- **Nenhuma lib de componentes** (Paper, Tamagui, gluestack): os componentes são `View`/`Text`/`Pressable` com classes. Ícones: `@expo/vector-icons`.

O modelo é `src/features/session/view/login-screen.tsx`: campo, botão e erro só com classes. Se as classes não surtirem efeito, algo destes cinco arquivos saiu do lugar (todos vêm no template): `babel.config.js` (`jsxImportSource: 'nativewind'` + preset `nativewind/babel`), `metro.config.js` (`withNativeWind(..., { input: './global.css' })`), `tailwind.config.js` (preset `nativewind/preset`, `content` cobrindo `app/` e `src/`, cores `var(--app-*)`), `global.css` (as três diretivas `@tailwind`) e `nativewind-env.d.ts` (tipos de `className`). `app/_layout.tsx` importa o `global.css` e envolve tudo no `ThemeProvider`.

### 4. Estado: zustand + MMKV

Um único gerenciador de estado no app inteiro: **zustand**. Um único lugar para estado persistido não sensível: **MMKV**, pelo `persist` do zustand. O que decide onde cada dado mora:

| Dado | Onde mora |
|---|---|
| Vale para mais de um componente, sobrevive à navegação, ou vem do servidor | Store zustand em `src/features/<feature>/viewmodel/createXStore.ts` (factory com deps) + `useXStore.ts` (singleton) |
| Precisa sobreviver ao fechar do app (preferências, filtro escolhido, cache de lista, rascunho) | A mesma store, com `persist(..., { name, storage: createJSONStorage(() => mmkvStateStorage) })` |
| Segredo (token, chave, PIN embrulhado) | `vault` (SecureStore), nunca MMKV |
| Efêmero de um componente só (texto sendo digitado, sheet aberta) | `useState` na view |

Não entram: Redux, MobX, jotai, React Query/SWR, `Context` como store, `AsyncStorage`. Se um dado do servidor precisa de cache e revalidação, é uma store com `load()`, contador de geração e `sessionEnded` (regras 3 a 5 de `references/architecture.md`). `src/services/storage.ts` já exporta `mmkvStateStorage`, `resetPersistedStores()` (logout) e `deviceStateStorage` (preferências do aparelho, como o tema, que sobrevivem ao logout); `createSessionStore` e o teste dele mostram a factory com deps falsas.

### 5. Falando com o backend

- **REST** (template): `createApiClient` em `src/services/api/client.ts`. Um método por rota, resposta validada com o schema do contrato, `401 TOKEN_EXPIRED` → uma renovação single-flight → uma nova tentativa, header `X-App-Version` para o backend recusar builds velhos (`426`). O corpo de erro do contrato é `{ code, error }`: `code` estável para o app decidir, `error` em pt-BR para mostrar.
- **GraphQL** (backend NestJS do `monorepo-setup`): reuse `@repo/graphql` com Apollo; client, auth link e retry em `references/graphql-client.md`.
- **Modo mock**: `EXPO_PUBLIC_API_MODE=mock` (padrão sem `.env`) roda o app inteiro contra `src/services/api/mock.ts`. Cresça o mock junto com o contrato: é ele que deixa testar telas e rodar no simulador sem backend.

URL da API: `EXPO_PUBLIC_API_URL`, do `.env` local no `expo start` e do `scripts/profiles.mjs` por perfil no release/OTA (com `EXPO_NO_DOTENV=1` e cache do Metro limpo: o Metro guarda `EXPO_PUBLIC_*` já embutidos). Tudo que é `EXPO_PUBLIC_*` fica legível dentro do app: **nunca segredo**. Emulador Android fala com o host em `10.0.2.2`; aparelho físico, pelo IP da máquina na LAN. Uma API atrás de Cloudflare Access não é alcançável pelo app: deixe a rota mobile fora do Access.

### 6. Rodar

```bash
cd apps/mobile
cp .env.example .env                           # ou sem .env = modo mock
pnpm exec expo run:android                     # ou run:ios (Mac): prebuild local + dev build no aparelho
pnpm --filter mobile start                     # Metro; o dev build conecta
```

`ios/` e `android/` nunca são commitados (o `expo prebuild` gera a cada build). Mudou algo nativo (plugin, permissão, lib nativa)? Novo dev build. Só JS? Metro basta.

O mesmo app roda no navegador (react-native-web, `expo export -p web`) e pode ser servido como `m.<dominio>`; módulo sem versão web ganha um irmão `.web.ts`. Detalhes em `references/pitfalls.md`; o redirect desktop ↔ `m.` fica no proxy, skill `spa-app-shell`.

### 7. Testes

`jest.config.js` tem dois projetos: `logic` (`*.test.ts`, Node puro, `react-native`/`expo-router` mockados para **lançar erro**) e `ui` (`*.test.tsx`, jest-expo + Testing Library). Fakes de MMKV e SecureStore em `test/fakes/`. Na RNTL 14, `render`, `fireEvent` e `unmount` são assíncronos: `await` em todos. Selector do zustand que devolve objeto/array novo trava a tela (`Maximum update depth`): derive com `useMemo` ou use `useShallow`. Veja os dois testes da feature `session` como modelo.

Node fixado em `.nvmrc`/`engines` igual ao da CI (o Apollo 4 quebra os testes de tela no Node 20). Lint com o `eslint.config.js` do template e `eslint`/`eslint-config-expo` declarados: sem config, `expo lint` instala tudo sozinho e suja o lockfile (`references/pitfalls.md`).

### 8. Build, release e lojas

- `references/build-and-release.md`: dev build local, ambientes, checks de CI (bundle de release é gate; `expo install --check` não), permissões, push (canal Android **antes** do prompt, `projectId` do Expo só para o push), checklist antes do release.
- **Release, OTA e lojas: skill `mobile-release`** (build local iOS/Android, OTA self-hosted com fingerprint, ficha da loja por API, exclusão de conta, Sign in with Apple, conta de revisão).
- **Ícones, splash e capturas: skill `store-assets`.**

### 9. Armadilhas conhecidas

`references/pitfalls.md`: cache do Metro × `EXPO_PUBLIC_*`; dependências que o pnpm exige declaradas no app; `expo install --check` fora do CI; Fabric `addViewAt … already has a parent` (sem animação entre grupos de rotas no Android, fechar o teclado antes de navegar, `expo-blur` só no iOS); push silencioso sem canal; RNTL `await`; `useShallow`; app na web servido em `m.`.

## O que fica a cargo de quem opera

- Apple Developer, Google Play Console, Firebase (se usado) e o projeto do Expo só para o Push Service (credenciais APNs `.p8` e FCM v1). Checklists na skill `mobile-release` (`references/credentials.md`).
- Um Mac para os builds de iOS (e de release em geral).
- Testar no aparelho físico o que o Jest não cobre (Keychain, biometria, push, câmera/localização).

## Próximos passos comuns

- Publicar (TestFlight, Play, OTA, ficha da loja): skill `mobile-release`.
- Ícone, splash, capturas e página de assets no admin: skill `store-assets`.
- Monorepo com backend e CMS: skill `monorepo-setup` (acrescente `apps/mobile` pelo checklist).
- API publicada com domínio para o app acessar: skill `docker-nginx-cloudflare-proxy`.
- Busca por similaridade no backend (ex.: evitar itens duplicados): skill `vector-db-pgvector`.
