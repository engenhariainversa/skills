# Armadilhas conhecidas (com sintoma, causa e correção)

Cada uma custou horas num app real. Leia antes de investigar um erro "impossível".

## Metro cache guarda EXPO_PUBLIC_*

**Sintoma:** build de produção (ou `expo export`) feito depois de outro com env diferente sai apontando para a API antiga.
**Causa:** o `babel-preset-expo` troca `process.env.EXPO_PUBLIC_*` pelo valor na transformação, e o Metro reaproveita a transformação em cache (`$TMPDIR/metro-cache`) quando o arquivo não mudou.
**Correção:** todo build de release, OTA e export começa com o cache vazio (`--clear` / `clearMetroCache()`), com `EXPO_NO_DOTENV=1`, e o binário é conferido antes de sair (a URL certa está lá e a outra não). Já embutido nos scripts da `mobile-release`.

## pnpm estrito: o app declara o que o Metro/babel resolve

**Sintoma:** Jest e typecheck passam, mas o bundle de release (Gradle/Xcode) ou o `expo export` falha, um erro por vez: `Cannot find module 'babel-preset-expo'`, `Cannot find module '@babel/plugin-transform-react-jsx'`, `Unable to resolve module react-native-css-interop/jsx-runtime`.
**Causa:** no pnpm sem hoisting, o Metro resolve a partir de `apps/mobile/node_modules` e só acha o que o `package.json` do app declara. `babel-preset-expo` é dependência do `expo`; `nativewind/babel` usa `@babel/plugin-transform-react-jsx` sem declarar; `jsxImportSource: 'nativewind'` injeta `react-native-css-interop/jsx-runtime` (dependência do `nativewind`).
**Correção:** os três declarados no app (já no template), nas versões que o SDK/NativeWind usam. Vale para qualquer pacote citado por nome em `babel.config.js`/`metro.config.js`. O CI roda um bundle de release para pegar isso.

## `expo install --check` não é gate de CI

**Sintoma:** o check quebra numa branch que não mexeu em dependência.
**Causa:** compara com o patch **mais recente** publicado para o SDK, consultado na hora.
**Correção:** passo manual antes do build de release; `expo install --fix` em PR próprio.

## Testes de tela falham só na sua máquina com `reading 'userAgent'`

**Sintoma:** `TypeError: Cannot read properties of undefined (reading 'userAgent')` nos testes `ui` (jest-expo), local; na CI passam.
**Causa:** o Apollo Client 4 lê `navigator.userAgent`, que no Node 20 sob jest-expo não existe; a CI roda Node 22.
**Correção:** Node fixado no repo e igual na CI e local: `.nvmrc` com `22` na raiz, `"engines": { "node": ">=22" }` no `package.json` da raiz e `node-version-file: .nvmrc` no `setup-node`. Teste que só falha numa máquina: compare `node -v` antes de depurar.

## `expo lint` suja o lockfile

**Sintoma:** depois de um `pnpm --filter mobile lint`, o `pnpm-lock.yaml` e o `package.json` do app aparecem alterados com ESLint e `eslint-config-expo`, numa tarefa que não mexia em dependência.
**Causa:** sem config versionada, o `expo lint` faz o bootstrap sozinho: instala os pacotes e cria a config, sem perguntar. `pnpm remove` depois não devolve o lockfile ao estado anterior.
**Correção:** `eslint.config.js` versionado no app (já no template) e `eslint` + `eslint-config-expo` declarados em `devDependencies` via `expo install` (versões do SDK), num commit próprio. Se o bootstrap já rodou: `git checkout -- pnpm-lock.yaml apps/mobile/package.json` e apague a config gerada.

## Fabric: `addViewAt … already has a parent` (Android)

**Sintoma:** crash no Android (nova arquitetura) ao trocar de grupo de rotas ou montar uma tela.
**Causa:** `react-native-screens` re-parenta views nativas no meio da transição. Gatilhos vistos: navegar entre grupos (auth ↔ onboarding ↔ tabs) com animação, navegar com o teclado aberto, `expo-blur` (experimental no Android/Fabric).
**Correção:** `animation: Platform.OS === 'android' ? 'none' : 'default'` no `Stack` raiz entre grupos; **fechar o teclado e esperar ele sumir** antes de `router.replace` (helper `dismissKeyboardAsync()` que resolve no `keyboardDidHide` ou após ~250 ms); `BlurView` só no iOS, no Android uma `View` translúcida.

## Push no Android chega silencioso

**Causa:** sem canal criado, ou canal com importância padrão.
**Correção:** canal `HIGH` criado antes do prompt e a cada abertura logada; o backend envia com esse `channelId` (`references/build-and-release.md`).

## RNTL 14: `await` em tudo

**Sintoma:** `overlapping act() calls`, depois `Unable to find an element` em algo que está no render; o teste seguinte do arquivo também falha.
**Causa:** na RNTL 14 `render`, `fireEvent.*` e `unmount()` são assíncronos.
**Correção:** `await` em todo `render`, `fireEvent` e `unmount`. Para esperar uma ação assíncrona da store, `findBy*` num elemento que só aparece no fim (de preferência `findByRole` com nome único).

## Tema "sistema" não acompanha o celular

**Sintoma:** com a opção "Sistema", o app não troca quando o celular muda de claro para escuro (ou fica preso no último tema escolhido à mão).
**Causa:** duas. `"userInterfaceStyle"` fixo (`"dark"`/`"light"`) no `app.json` trava a aparência e o `useColorScheme()` nunca muda. Ou `colorScheme.set` do NativeWind recebeu o esquema resolvido: ele chama `Appearance.setColorScheme`, que sobrepõe o `useColorScheme()` até alguém chamar `set('system')`.
**Correção:** `"userInterfaceStyle": "automatic"` (o padrão escuro vem da store, não do `app.json`) e `colorScheme.set(preference)` com a preferência crua, como no `ThemeProvider` do template. Rebuild nativo depois de mexer no `app.json`.

## zustand: selector que devolve objeto/array novo

**Sintoma:** `Maximum update depth exceeded` (tela ou teste).
**Causa:** `useStore((s) => s.items.filter(...))` devolve um array novo a cada render; o `useSyncExternalStore` vê outro valor e renderiza de novo, sem fim.
**Correção:** selecione campos estáveis e derive com `useMemo` na view, ou `useShallow` de `zustand/react/shallow` quando o selector precisa devolver objeto/array. Selectors derivados testados em Node puro.

## O mesmo app na web (react-native-web) servido em `m.`

O app Expo roda no navegador do celular com `expo export --platform web` (react-native-web) e vira o site mobile `m.<dominio>`: um código para app e web móvel.

- `app.json` → `"web": { "bundler": "metro", "output": "single", "favicon": "./assets/favicon.png", "lang": "pt-BR" }`; dependências `react-native-web`, `react-dom` (mesma versão do React) e `@expo/metro-runtime`.
- Módulo sem versão web (SecureStore, login nativo, Apple): arquivo irmão `.web.ts` com a implementação do navegador (ex.: `vault.web.ts` em memória/cookie HttpOnly do backend; Apple sem botão).
- Build: `EXPO_PUBLIC_API_URL=<api> pnpm exec expo export -p web --output-dir dist-web --clear`; servido por um nginx próprio (target `mobile-web` no Dockerfile do monorepo): `index.html` com `no-cache`, `/_expo/static` com `immutable`, fallback para `index.html`. O CORS da API inclui a origem `m.`.
- O redirect desktop ↔ `m.` (UA, cookie, `?versao=`) fica no proxy, não no app: skill `spa-app-shell`.
- As capturas de loja usam esse mesmo export em modo demo: skill `store-assets`.

## iOS 27 fecha na abertura

App linkado com o SDK 27 sem UIScene morre antes do JS. Config plugin e detalhes na skill `mobile-release` (`references/store-compliance.md`). OTA não corrige.
