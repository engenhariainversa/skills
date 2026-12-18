---
name: spa-app-shell
description: PREMISSA OBRIGATÓRIA de todo painel web (app logado, CMS, admin) em Next.js - shell em packages/ui sobre o Sidebar do shadcn (recolhível em ícones, estado em cookie lido no servidor, Ctrl/Cmd+B), perfil no rodapé, navbar (topbar) com título, descrição e ações da página declarados num lugar só com <PageBar> (o mesmo título no document.title via metadata), conteúdo sem <h1> em 100% da largura e teste que reprova página sem PageBar, sem metadata ou com <h1> no conteúdo. Cobre também a versão mobile em m.<dominio> com redirect por dispositivo no nginx (?versao= > cookie > Client Hints > UA), testado com nginx real. Use sempre que o usuário pedir "painel", "dashboard", "admin", "CMS", "área logada", "sidebar/menu lateral", "layout do app", "breadcrumb", "topbar", "navbar", "título da página", "cabeçalho da página", "menu de perfil", "tela nova no painel", "versão mobile do site", "subdomínio m.", "redirecionar celular", ou ao criar a primeira tela de qualquer app web logado.
---

# Shell de painel (SPA) + subdomínio m.

**Premissa**: todo painel do monorepo (app, CMS, admin) usa este shell, do mesmo pacote. Painel com layout próprio diverge na terceira tela e o usuário reaprende cada área. O admin não é exceção: é o mesmo shell com outro `nav`.

**O mesmo shell, outra população.** O CMS/admin é operado pela equipe (`StaffUser`), não pelos usuários do produto (`User`): login, sessão, cookies e permissões próprios (skill `nestjs-api-baseline`, `references/auth.md`). No painel isso significa:

- App de staff em host próprio (`cms.<dominio>` ou `admin.<dominio>`), `createSession` com prefixo `<app>_staff` e os prazos de staff, `loadUser` = `staffMe`. Nunca uma rota `/admin` dentro do app do produto que reaproveita a sessão dele.
- Tela de login do staff fora do grupo `(shell)`: só "Continuar com Google", depois a tela do código (MFA sempre). Sem cadastro. Erro `STAFF_NOT_INVITED` mostra "peça um convite a um admin".
- **Primeiro acesso (`/setup`)**: num deploy novo, sem ninguém na equipe, o middleware manda toda rota do admin para `/setup`; depois do primeiro admin, `/setup` manda para o login. A tela fica fora do `(shell)`, como o login, e pede o token de primeiro acesso (`SETUP_TOKEN` do `.env` ou do log da API), o nome e o e-mail; ao criar, vai para `/login?setup=ok` e o admin entra com o Google daquele e-mail. Copie `assets/admin/` (`middleware.ts`, `lib/setup.ts`, `app/setup/{page,setup-form,actions}.tsx`, `test/setup-redirect.test.ts`) e adicione `input label` do shadcn ao `@repo/ui`. A API (`/setup/status`, `POST /setup`, token, corrida) está na skill `nestjs-api-baseline`.
- `/sem-acesso` para membro desativado ou sem permissão na página. O `nav.ts` do staff filtra por `staffMe.permissions` (`@StaffCan` na API é o controle; esconder item não é).
- O rodapé do perfil mostra o papel de staff e "Sair" chama `staffLogout`. Nenhum link "ver como usuário" que monte sessão do app.

Pré-requisito: design system da skill `web-design-system` (tokens, `@repo/ui`, tema por cookie).

## Anatomia

```
┌ SidebarHeader h-14: logo + nome ── [recolher] ┬ Navbar h-14 sticky: Trilha / Título(h1)  ── [ações] [⋯] ┐
│                                               │                     descrição (menor)                    │
│ SidebarContent: grupos do nav.ts              │ conteúdo: filtros/tabela/form, sem <h1>, w-full, sem max-w│
│   ativo por prefixo, tooltip quando recolhida │                                                           │
│ SidebarFooter: avatar · nome/papel ▾          │                                                           │
│   (tema · idioma · versão mobile · sair)      │                                                           │
└───────────────────────────────────────────────┴───────────────────────────────────────────────────────────┘
```

- **Nada de menu no topo.** Navegação é a sidebar; a topbar (navbar) é identidade (onde estou) e ação (o que faço aqui).
- **O título da página fica na navbar, não no conteúdo.** À esquerda, no lugar do espaço vazio: o título (ex.: "Usuários"), renderizado como o único `<h1>` da tela.
- **A descrição curta vai na navbar**, embaixo do título, em texto menor e cor secundária (`text-xs text-muted-foreground`). Abaixo de `md` ela some e vira tooltip do título; só o título fica.
- **O conteúdo começa direto no que interessa** (filtros, tabela, formulário). Nada de `<h1>` nem título repetido no topo do corpo.
- **Ações principais SEMPRE na navbar**, à direita, alinhadas ao título ("Novo usuário", "Exportar"). Quando não cabem, viram "⋯".
- **Detalhe mostra o item**: título = "Maria Silva", com a trilha curta "Usuários / Maria Silva"; abaixo de `sm` a trilha vira um botão voltar.
- **Declarado num lugar só**: cada página monta um `header = { title, description, parents }`, entrega à `<PageBar>` (que renderiza tudo na navbar) e à `metadata` da rota (`pageMetadata(header)`). O `document.title` usa o mesmo título, com o template do layout (`%s · <Nome do App>`). A `<PageBar>` é a forma declarativa de um `usePageHeader({ title, description, actions })`: componente porque a página do App Router é de servidor e as ações precisam do portal com o estado da página.
- **Vale para todo painel web (app, CMS, admin).** O mobile (`m.<dominio>` e app nativo) continua com o título no header da navegação (skill `react-native-mobile-app`).
- **Largura toda.** Painel é tabela, formulário, gráfico: `max-w` desperdiça a tela de quem trabalha nela.

## Passo a passo

### 1. Componentes do shadcn

```bash
cd packages/ui
pnpm dlx shadcn@latest add sidebar breadcrumb dropdown-menu avatar tooltip button sheet sonner
```

Dois ajustes no que veio (porte completo em `web-design-system` → `references/shadcn-port.md`):

- `src/hooks/use-mobile.ts`: `MOBILE_BREAKPOINT = 1024`. Abaixo de `lg` a sidebar vira Sheet; entre 768 e 1024 um trilho de ícones aperta demais o conteúdo.
- `src/components/sidebar.tsx`: `SIDEBAR_COOKIE_MAX_AGE = 60 * 60 * 24 * 365` (a escolha dura um ano, não uma semana). O nome do cookie (`SIDEBAR_COOKIE_NAME`) tem que bater com `shell/sidebar-state.ts`.

O `SidebarProvider` já traz Ctrl/Cmd+B, grava o cookie ao alternar e mostra o `tooltip` dos itens quando recolhida.

### 2. Shell no pacote

Copie `assets/packages/ui/src/shell/` para `packages/ui/src/shell/`. Exports (já no `package.json` da skill `web-design-system`): `@repo/ui/shell`, `@repo/ui/shell/nav`, `@repo/ui/shell/sidebar-state`, `@repo/ui/shell/page-bar-audit`, `@repo/ui/shell/page-header`.

| Arquivo | Papel |
|---|---|
| `app-shell.tsx` | componente de **servidor**: transforma ícones do nav em elementos (função não atravessa para o cliente) e monta tudo |
| `app-sidebar.tsx` | header com logo + recolher; nav; rodapé com perfil e dropdown (tema, idioma, versão mobile, sair). Tema na ordem Escuro, Claro, Sistema, com Escuro marcado para quem nunca escolheu; troca otimista (`applyTheme`) e volta ao anterior se a server action falhar |
| `topbar.tsx` | navbar sticky h-14; slot do título à esquerda, slot de ações à direita, medição e menu "⋯" |
| `page-bar.tsx` | `PageBarProvider` (com o `titleTemplate`), `<PageBar title description parents>` e `<PageActions order>`, por portal; sincroniza o `document.title` |
| `page-header.ts` | sem `'use client'`: tipo `PageHeader`, `pageMetadata(header)` para a `metadata` da rota e `formatDocumentTitle` |
| `nav.ts` | tipos do nav e `currentHref` (mais específico vence; raiz só exata) |
| `page-bar-audit.ts` | auditoria estática usada pelo teste de cada app |
| `version-link.tsx` | link "Versão mobile/desktop" (um `<a>`, nunca `next/link`) |

Textos entram por `labels` (padrão pt-BR): o pacote não fixa idioma.

### 3. No app

Copie `assets/app/` para `apps/<app>/`:

- `app/(shell)/layout.tsx`: `metadata.title = { template: '%s · <Nome do App>', default }` e o mesmo template em `titleTemplate` do `AppShell`. Lê no servidor o cookie da sidebar e o do tema e passa `sidebarDefaultOpen` e `theme`. Primeiro HTML com a largura e as cores certas. Sem cookie, `parseTheme` devolve `'dark'`: o painel nasce escuro (padrão do produto; quem quer claro ou sistema escolhe no menu de perfil).
- `app/(shell)/nav.ts`: menu como dado `{ href, label, icon }` em grupos; filtro por papel aqui. Esconder item não é controle de acesso.
- `app/(shell)/itens/page.tsx` e `itens/[id]/page.tsx`: modelo de página. `const header = { title, description }` → `export const metadata = pageMetadata(header)` → primeira coisa renderizada é `<PageBar {...header}>` com as ações como filhos. Detalhe: `generateMetadata` e a página leem o item pelo mesmo `cache()` e montam o header numa função só (`parents` = a lista). Submit de formulário na navbar: `<Button type="submit" form="<id>">`.
- `test/page-bar.test.ts`: reprova página do grupo `(shell)` sem `<PageBar>`, página sem `metadata`/`generateMetadata` e qualquer `<h1>` no conteúdo (`app/(shell)` ou `components/`, inclusive `as="h1"` e `aria-level={1}`; comentário não conta). Exceção vai em `allowH1` com o motivo. Fora do Next, `requireMetadata: false` (o `document.title` vem só da `<PageBar>`).

Página sem `<PageBar>` ainda mostra o rótulo da seção (derivado do nav), mas o teste reprova: é fallback, não padrão.

### 4. Router fora do Next (opcional)

Se o mesmo shell roda num Electron/Vite com react-router, troque `next/link` e `usePathname` por um adaptador: um `PlatformProvider` com `{ Link, usePathname, navigate }` no pacote, implementado com `next/link` no web e com o router do outro lado. Só vale o custo quando existe o segundo consumidor.

## Subdomínio m. (versão mobile)

Quando o painel tem versão própria para celular, ela mora em `m.<dominio>` e o redirect por dispositivo mora **no nginx do proxy**, não no app: um lugar decide os dois sentidos, antes de qualquer HTML, e é testável com nginx real. Leia `references/m-subdomain.md` antes de começar; resumo:

- Ordem: `?versao=` (grava cookie `<app>_version`, 1 ano) > cookie > `Sec-CH-UA-Mobile` > regex de UA (tablet = desktop).
- 302, só GET/HEAD, query preservada, caminho traduzido por map (sem equivalente → `/`), nunca em assets, `/api`, auth, `/health` e links de e-mail. Anti-laço propagando `?versao=`. `Vary` + `Accept-CH` nas páginas.
- `assets/nginx/m-redirect.conf` (maps + server desktop + server m.), `assets/nginx/test-redirects.sh` (docker + curl, na CI), `assets/mobile-web/nginx.conf` (SPA: index `no-cache`, bundles `immutable`, `/health`).
- O m. é o app Expo exportado para web (`expo export -p web`, skill `react-native-mobile-app`) num container próprio.
- **Ordem de deploy**: container do m. → server `m.<dominio>` → ingress + CNAME (skill `docker-nginx-cloudflare-proxy` ou `cloudflare-tunnel-hostnames`) → CORS da API com a origem do m. → `/health` 200 de fora → **só então** liga o sentido desktop→m. → link "Versão mobile" no perfil.

## Admin: primeiro acesso

`assets/admin/` (vai para `apps/<admin>/`):

| Arquivo | Papel |
|---|---|
| `middleware.ts` | `setupMiddleware(status)`: primeiro o `setupRedirect` (pendente → `/setup`; feito → `/setup` vai ao login), depois a checagem do cookie de sessão de staff. Matcher fora de estáticos |
| `lib/setup.ts` | `LOGIN_PATH` (o mesmo do `createSession`) e `setupState()` para a página, criado na primeira chamada |
| `app/setup/page.tsx` | tela fora do `(shell)` (sem `PageBar`; o `<h1>` é o dela), `force-dynamic`, confere o estado no servidor |
| `app/setup/actions.ts` | server action: `POST /setup` com `proxyFetch`; 410 vai ao login, erro volta como código; o token nunca volta |
| `app/setup/setup-form.tsx` | `useActionState`, campos token (password, `autocomplete=off`), nome e e-mail, mensagens por código |
| `test/setup-redirect.test.ts` | o middleware redireciona nos dois estados e não redireciona com a API fora |

O middleware só evita piscar: com a API fora (`unknown`) ninguém vai para `/setup`, e o `POST /setup` exige o token de qualquer jeito.

## Pegadinhas

- `next/link` para `?versao=` não passa pelo nginx (navegação no cliente). Use `<a>`.
- O `if` com `return` dentro de `location` é seguro; não ponha `proxy_pass` dentro de `if`.
- `<app>` nos nomes de variável do nginx: minúsculas e `_`, sem hífen.
- `page.tsx` com `'use client'` não pode exportar `metadata`: a página fica de servidor (declara o header e a `<PageBar>`) e a parte interativa vai para um componente cliente filho.
- Descrição longa demais para uma linha: ela é truncada. Se não cabe numa frase, é texto de ajuda do conteúdo, não descrição da página.
- Topbar com ações demais até no "⋯": a página está fazendo coisa demais; quebre em abas ou subpáginas.
- Telas do painel (`references/pitfalls.md`): grid sem `grid-cols` com texto `nowrap` alarga a página (teste
  `scrollWidth <= clientWidth`); `client.clearStore()` e reler depois de trocar a sessão; consulta inicial mesclada
  com eventos, evento vence; `useNavigate` do React Router 7 fora das deps; `scrollLeft` no `useLayoutEffect`;
  `blob:` no `img-src` da CSP; CSV para Excel pt-BR.

## Próximos passos

- Monorepo, Dockerfile com target `mobile-web`, CI: skill `monorepo-setup`.
- Publicar `m.<dominio>` e o vhost versionado: skill `docker-nginx-cloudflare-proxy`.
- Ícones e imagens da marca para o m. e as lojas: skill `store-assets`.
