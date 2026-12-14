---
name: web-design-system
description: Monta o design system de um monorepo web (Next.js + Tailwind v4 + shadcn/ui) com uma fonte única de tokens em packages/brand (TypeScript → theme.css gerado com data-theme escuro (padrão)/claro/sistema + preset NativeWind para o app mobile), teste de paridade e de contraste WCAG AA, packages/ui com shadcn tematizado pela marca, tema por cookie lido no servidor (sem flash), fontes locais, catálogo /dev/components e um teste que reprova cor solta. Use sempre que o usuário falar em "design system", "tokens", "tema claro/escuro", "dark mode", "paleta/cores da marca", "shadcn", "componentes compartilhados", "catálogo de componentes", "guia de marca", "a tela está com cara de feita por IA", "fonte não carrega no build", ou antes de criar as primeiras telas de um app web novo.
---

# Design system web: brand + ui

## Modelo

```
packages/brand  tokens.ts ──gera──> theme.css (Tailwind v4, --app-*, data-theme)
                    │      └──────> tailwind.preset (NativeWind, mesmas --app-*)
                    └──────────────> contrast.ts (pares AA, testados)
packages/ui     shadcn/ui (código copiado, tematizado) + styles.css (variáveis do shadcn → --app-*) + cn + fonts
apps/*          globals.css importa os dois; layout lê o cookie do tema; /dev/components
```

Por quê: **um token, web e mobile**. Cor definida em um arquivo só não diverge entre telas, temas e plataformas, e dá para testar (paridade, contraste, cor solta). Tailwind v4 porque é o que o shadcn e o NativeWind falam; CSS puro obriga a portar cada componente na mão.

**Design system vem antes das telas.** Tela feita antes dele nasce com cor solta e vira migração.

## Passo a passo

### 1. `packages/brand`

Copie `assets/packages/brand/` (estrutura de pacote da skill `monorepo-setup`). Troque os valores em `src/tokens.ts` pela paleta da marca; os **nomes** são semânticos e ficam (`bg`, `surface`, `text-muted`, `primary`, `primary-ink`, `danger`...).

```bash
pnpm --filter @repo/brand gen:css      # regrava src/theme.css a partir de tokens.ts
pnpm --filter @repo/brand contrast     # tabela AA em Markdown; sai 1 se algum par falhar
pnpm --filter @repo/brand test         # paridade CSS↔TS↔preset + todos os pares AA
pnpm --filter @repo/brand build        # dist/ para o tailwind.config.js do mobile (CJS)
```

- `theme.css` é **gerado e versionado**. O teste compara byte a byte com `renderThemeCss()`: editar cor no CSS à mão reprova a CI.
- **Escuro é o padrão** (`defaultScheme` em `tokens.ts`): escuro em `:root`/`[data-theme='dark']`, claro em `[data-theme='light']`, "sistema" = `[data-theme='system']` explícito, que nasce escuro e troca para claro em `@media (prefers-color-scheme: light)`. Por quê: escuro é o padrão do produto em web, painel/admin/CMS, `m.` e mobile; quem quer claro ou seguir o SO escolhe no menu de perfil. Sem cookie e sem atributo o primeiro HTML já sai escuro. O atributo vale em qualquer elemento (é assim que o catálogo mostra os temas lado a lado). Projeto que precise nascer claro troca `defaultScheme` e `DEFAULT_THEME` (`@repo/ui/lib/theme`) juntos e regera o CSS.
- `@theme inline` liga `--color-<token>` a `var(--app-<token>)`: `bg-surface` troca de tema sozinho, sem `dark:` nas telas.
- Mobile: `tailwind.config.js` usa `require('@repo/brand/tailwind-preset').default` e o `ThemeProvider` aplica `vars(themeVars(scheme))`. As classes viram `bg-app-surface`, as mesmas variáveis do web (skill `react-native-mobile-app`, que hoje traz `src/theme/tokens.ts` próprio: troque por este pacote).
- Par de cor novo na interface = linha nova em `src/contrast.ts`. Cole a tabela no `docs/brand.md`.

### 2. `packages/ui`

Copie `assets/packages/ui/`. O `components.json` aponta os aliases para `@repo/ui/...`: o CLI do shadcn escreve no pacote, nunca no app.

```bash
cd packages/ui
pnpm dlx shadcn@latest add button input label select switch card badge table tabs dialog alert-dialog dropdown-menu tooltip skeleton sonner
```

Cada componente que entra passa pelo porte de `references/shadcn-port.md` (sem cor solta, sem sombra, sem `dark:`, sem `next-themes`, sem controle nativo). Os apps recebem `transpilePackages: ['@repo/ui']`; o pacote é consumido como fonte.

`src/styles.css` liga cada variável do shadcn a um `--app-*`. Nenhum literal de cor ali.

### 3. App Next

Copie `assets/app/app/` para `apps/<app>/app/` (mescle com o que existir):

- `globals.css`: `tailwindcss` → `@repo/brand/theme.css` → `@repo/ui/styles.css` → `@source` do pacote. A ordem importa; sem o `@source` as classes usadas dentro do `@repo/ui` não são geradas.
- `layout.tsx`: lê o cookie `<app>_theme` com `cookies()` e escreve `data-theme` no `<html>`, **sempre** (sem cookie, `parseTheme` devolve `'dark'`; "sistema" vai como `data-theme="system"`). O primeiro HTML já sai certo: **sem flash e sem script inline**. `generateViewport` põe o `theme-color` (barra do navegador no celular) na cor do fundo do tema; em "sistema", um por esquema com `media`. `localStorage` + script no `<head>` funciona, mas é um segundo caminho de verdade e pisca quando o script atrasa.
- `theme-actions.ts`: server action que grava o cookie (1 ano, HttpOnly). O cliente chama `applyTheme()` antes, para a troca ser instantânea (e volta ao anterior se a action falhar). O seletor de tema mora no menu de perfil do shell (skill `spa-app-shell`), na ordem Escuro, Claro, Sistema.
- Fontes: `@repo/ui/fonts` com `next/font/local` e woff2 no repo (`packages/ui/assets/fonts/`). `next/font/google` baixa no build e quebra o build em Docker quando a rede falha. Evite as fontes que todo projeto gerado usa por padrão (Inter, Geist, Roboto): a tipografia é metade da cara da marca.

### 4. Catálogo `/dev/components`

`assets/app/app/dev/components/`: todo componente nos estados que importam, escuro e claro lado a lado. `?theme=light` (ou `dark`) mostra um tema só (screenshot, revisão de contraste), `?theme=system` confere a media query; `?role=<papel>` embrulha o catálogo na moldura do painel com o nav daquele papel e a navbar no padrão (título, descrição, ação primária à direita). `notFound()` em produção. Sem backend, sem Storybook: a rota usa o mesmo CSS, fontes e providers do app, e não é um segundo build para manter.

### 5. Teste de cor solta

`assets/packages/ui/src/no-loose-colors.test.ts` varre `apps/` e `packages/` (menos `packages/brand`) e reprova hex, `rgb()/hsl()/oklch()` literais e classes de paleta crua (`bg-blue-500`, `text-gray-600`, `bg-white`). Exceção real (e-mail HTML, `next/og`) importa o hex de `@repo/brand` ou marca a linha com `cor-ok: <motivo>`. Base antiga com muita cor solta: codemod de uma passada, depois o teste vira obrigatório na CI (`references/shadcn-port.md`).

### 6. `docs/brand.md`

Modelo em `references/brand-guide.md`: conceito, logo, tabela de tokens, regras de cor, contraste, tipografia, forma, tom de voz. É o que se lê antes de desenhar tela.

## Direção visual (regras que o teste não pega)

- **Sem cara de site feito por IA**: nada de badge/pílula genérica em cima de título, gradiente de fundo, emoji em botão, cards idênticos em grade de três, ícone dentro de círculo colorido.
- **Cor de destaque só em ação** (botão primário, link, item ativo, foco). **Vermelho só em erro** e destruição.
- **Sem sombra**: profundidade por borda fina (`border`) e `surface-raised`.
- **Um primário por tela**; o resto é `outline`/`ghost`. Em painel ele mora na navbar, à direita.
- **Hierarquia de título do painel**: o título da página é o `<h1>` da navbar (`text-base font-semibold`), a descrição vem embaixo (`text-xs text-muted-foreground`, some abaixo de `md`). O conteúdo não tem `<h1>`: seções usam `<h2>`/`CardTitle`. Teste em `spa-app-shell` (`auditPageBars`). O mobile segue o header da navegação.
- **Estado = cor + ícone ou texto**, nunca só cor.
- **Alvo de toque de 44 px** no celular; foco visível (`ring`) em tudo que é clicável.
- **`prefers-reduced-motion`** zera animação (já no `styles.css`).
- Componentes sempre do `@repo/ui`; nada de `<button>`/`<select>`/`window.confirm` soltos nas telas.

## Pegadinhas

- `--font-heading` do Tailwind e a variável do `next/font` não podem ter o mesmo nome (referência circular, fonte some): por isso `--font-face-*`.
- Cookie lido no layout deixa a rota dinâmica. Painel logado já é; landing estática não lê cookie e nasce escura pelo `:root` (para seguir o SO, `data-theme="system"` fixo no `<html>`).
- **"Sistema" precisa do atributo.** Sem `data-theme` vale o padrão (escuro), não o SO: `themeAttribute` devolve `'system'` em vez de vazio, e `applyTheme` nunca apaga o atributo. Código antigo que fazia `delete dataset.theme` para "sistema" passa a forçar escuro.
- Base que já existia com claro no `:root`: quem tinha cookie mantém a escolha; quem não tinha passa a ver escuro. Anuncie a troca.
- Mobile lê o preset de `dist/`: `turbo build` do brand antes do Metro (`build.dependsOn: ["^build"]`).
- Tema que deve seguir a pessoa entre aparelhos: grave também no usuário e reescreva o cookie no login.
- shadcn CLI num pacote sem `src/lib/utils.ts` gera `import { cn } from "cn"`: crie o `utils.ts` antes do primeiro `add` (`references/shadcn-port.md`).

## Variante sem Tailwind

O padrão é Tailwind. Para app ou site que não quer etapa de build de CSS, a mesma fonte de tokens alimenta CSS puro: classes `<prefixo>-<componente>`, variante e estado em `data-variant`/`data-state`, variáveis do shadcn apontando para os tokens, e o mesmo esquema de tema (escuro no `:root`, "sistema" por atributo + `prefers-color-scheme`). Receita em `references/no-tailwind.md`.

## Próximos passos

- Painel (app, CMS, admin) sobre este design system: skill `spa-app-shell` (obrigatória).
- Ícone de app, splash, favicon e imagens de loja a partir do SVG da marca: skill `store-assets`.
- App mobile com os mesmos tokens: skill `react-native-mobile-app`.
