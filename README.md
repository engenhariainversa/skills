# Skills — Engenharia Inversa

Skills do [Claude Code](https://code.claude.com) que capturam, passo a passo, como tirar um projeto do zero e colocar no ar num servidor próprio, tudo em Docker. Nasceram de projetos reais (landing page com formulário de voluntários e o monorepo da Engenharia Inversa) e servem de receita para os próximos.

| Skill | O que faz |
|---|---|
| [`nextjs-docker-bootstrap`](skills/nextjs-docker-bootstrap/SKILL.md) | Cria e roda um Next.js (App Router, TS, Tailwind, pnpm) **sem instalar Node na máquina**. Dockerfile multi-stage, compose com profiles `dev` (hot reload) e `prod` (standalone). |
| [`docker-nginx-cloudflare-proxy`](skills/docker-nginx-cloudflare-proxy/SKILL.md) | Um nginx como proxy reverso por domínio e Cloudflare Tunnel na entrada, sem abrir portas no roteador. Criação do proxy e inclusão de novos apps. **Pré-requisitos de Cloudflare** (token de deploy com escopo mínimo em `cloudflare.env`) e scripts por API: validação só leitura, ingress no túnel compartilhado com backup/diff/verificação dos outros sites e DNS que não apaga legado sem confirmação. |
| [`cloudflare-tunnel-hostnames`](skills/cloudflare-tunnel-hostnames/SKILL.md) | Hostname novo num túnel existente **pela CLI**: login do `cloudflared` na zona certa, ingress, CNAME via `tunnel route dns`, Access com allowlist de e-mails e validação de fora. |
| [`github-selfhosted-deploy`](skills/github-selfhosted-deploy/SKILL.md) | Push na `main` → runner self-hosted → `.env` gerado no servidor (fora do checkout) → migration em container avulso → `up --wait` → health de dentro e pelo proxy → **rollback automático para `:previous`** (testável por `workflow_dispatch`). Variante blue-green. **CI em runner self-hosted** (pool separado do deploy, slice do systemd, Postgres em porta aleatória, agregador `ci`, job que sobe as imagens de produção). Registro do runner por script, com um único bloco de sudo. |
| [`monorepo-setup`](skills/monorepo-setup/SKILL.md) | Monorepo pnpm workspaces + Turborepo (`apps/` + `packages/` com `brand`, `ui`, `database`, `graphql`, `api-contract`): Next.js + NestJS GraphQL (**Subscriptions via WebSocket desde o dia 1**) + Prisma, um Dockerfile multi-target, compose dev/prod com `${VAR:?}` e healthcheck em todo serviço, check de migrations, `CLAUDE.md` com o processo do agente e `docs/lessons`/`docs/decisions`. Regras para **vários agentes em paralelo**. |
| [`nextjs-server-action-form`](skills/nextjs-server-action-form/SKILL.md) | Formulário com Server Action + `useActionState`, validação por campo, honeypot, persistência em JSON e teste por `curl`. |
| [`vector-db-pgvector`](skills/vector-db-pgvector/SKILL.md) | Busca por similaridade no próprio Postgres: imagem com pgvector (e variante com PostGIS), serviço de embeddings local (fastembed, CPU, 384 dim), Prisma com `Unsupported` + SQL cru, k-NN por cosseno, sweeper, calibração de limiar e dedup de conteúdo gerado por agente. |
| [`react-native-mobile-app`](skills/react-native-mobile-app/SKILL.md) | App Expo (SDK 57, RN 0.86) com expo-router em `apps/mobile`: NativeWind com os tokens da marca, estado só em zustand com MMKV + SecureStore, client de API com modo mock e contrato zod compartilhado, Jest em dois projetos, push e armadilhas do RN. |
| [`mobile-release`](skills/mobile-release/SKILL.md) | Publicação do app **sem EAS**: build local (xcodebuild + chave da App Store Connect, Gradle com assinatura injetada e senha no Keychain), perfis de ambiente, URL da API conferida no binário, **OTA em servidor próprio** (manifest assinado, `runtimeVersion` por fingerprint, canais, produção a partir de tag), ficha da loja versionada com sync por API e checklist de conformidade (excluir conta, Sign in with Apple, conta de revisão, UIScene). |
| [`store-assets`](skills/store-assets/SKILL.md) | Ícones, splash e adaptive gerados do SVG da marca; screenshots e capas por Playwright sobre o app web em modo demo, nos tamanhos oficiais e validados; **página no admin para baixar os assets**; ícones web e OG por `next/og`; logo de e-mail inline. |
| [`web-design-system`](skills/web-design-system/SKILL.md) | `packages/brand` (tokens semânticos claro/escuro como fonte única → `theme.css` Tailwind v4 + preset NativeWind, contraste AA testado) e `packages/ui` (shadcn/ui tematizado), **escuro como tema padrão** (claro e sistema como opção) por cookie sem flash, fontes locais, catálogo `/dev/components`, teste que barra cor solta e regras de direção visual. |
| [`spa-app-shell`](skills/spa-app-shell/SKILL.md) | **Padrão de todo painel web** (app, CMS, admin): sidebar recolhível em ícones, navbar na altura da logo com título, descrição e ações da página (`PageBar`, o mesmo título no `document.title`), conteúdo sem `<h1>` em 100% de largura, perfil no rodapé. E o **subdomínio m.**: redirecionamento por dispositivo no nginx (celular → m., desktop → versão desktop) com escape hatch, testado com nginx real. |
| [`nestjs-api-baseline`](skills/nestjs-api-baseline/SKILL.md) | Base de segurança do backend NestJS: todo projeto nasce com **login Google + MFA por código de e-mail** e com **usuários do produto separados da equipe do CMS/admin** (tabelas, segredo JWT, cookies e permissões próprios), **primeiro admin pelo `/setup`** (token de uso único, à prova de corrida, fechado para sempre depois), refresh token com rotação e detecção de reuso, sessão web no Next (single-flight, `safeNext`), chaves de API só com hash, matriz de permissões testada, rate limit em camadas, catálogo de erros (nunca 502/504), segredos cifrados com rotação de chave, env validado no boot, e-mail transacional, upload por magic bytes e testes de DI e schema. |
| [`postgres-jobs-webhooks`](skills/postgres-jobs-webhooks/SKILL.md) | Fila e jobs **no próprio Postgres, sem Redis** (`SKIP LOCKED`, reclaim, backoff, `drain()` para teste), webhooks de saída (outbox, assinatura HMAC com timestamp, anti-SSRF com IP fixado) e de entrada (evento bruto, estado buscado no provedor, idempotência), `Idempotency-Key` em POST público e SSE de progresso. |
| [`nextjs-seo-i18n`](skills/nextjs-seo-i18n/SKILL.md) | SEO e GEO no App Router: metadata com hreflang, JSON-LD num `@graph`, sitemap, robots, `llms.txt`, teste do HTML pré-renderizado; i18n com next-intl em catálogos por área e testes de paridade; analytics só com consentimento; landing editável com revalidação e fallback da última resposta boa. |
| [`llm-providers-mcp`](skills/llm-providers-mcp/SKILL.md) | Provedores de LLM atrás de uma interface (escolha por env, classificador único de erro, fallback, custo por chamada, fake para teste), servidor MCP do app (HTTP sem estado e stdio para a equipe) e Claude Agent SDK com ferramentas in-process. |
| [`electron-desktop-release`](skills/electron-desktop-release/SKILL.md) | App desktop Electron: IPC validado, sessão no chaveiro do sistema, login pelo navegador com deep link, build Mac/Windows/Linux, assinatura ad-hoc, **release e auto-update servidos pelo próprio servidor** (sem GitHub Releases) e E2E com Playwright. |
| [`project-baseline`](skills/project-baseline/SKILL.md) | Confere um projeto contra o padrão de todas as skills e entrega o que falta, com prioridade (P0/P1/P2) e a skill que resolve cada item. Também serve de roteiro de pré-requisitos para projeto novo. |

## Instalar

### Como plugin (recomendado)

Dentro do Claude Code:

```
/plugin marketplace add engenhariainversa/skills
/plugin install deploy-kit@engenhariainversa
```

As skills passam a ser sugeridas automaticamente e também podem ser chamadas como `/deploy-kit:nextjs-docker-bootstrap` etc.

### Copiando as pastas

Para o usuário inteiro:

```bash
git clone https://github.com/engenhariainversa/skills.git ~/engenhariainversa-skills
mkdir -p ~/.claude/skills
for s in ~/engenhariainversa-skills/skills/*; do ln -sfn "$s" ~/.claude/skills/$(basename "$s"); done
```

Só para um projeto: os mesmos links em `.claude/skills/` dentro do repositório.

## Fluxo completo de um projeto novo

0. `project-baseline`: percorra o checklist como roteiro; as linhas P0 são o mínimo para ir a produção.
1. `nextjs-docker-bootstrap` (app único) ou `monorepo-setup` (landing + painéis + api no mesmo repo): scaffold + Docker (dev e prod).
2. `web-design-system` antes das telas, depois `spa-app-shell` em todo painel (e o subdomínio m., se houver versão mobile web).
3. `nextjs-server-action-form`: se houver formulário.
4. `docker-nginx-cloudflare-proxy` + `cloudflare-tunnel-hostnames`: vhost versionado no repo, hostname no túnel.
5. `github-selfhosted-deploy`: CI e deploy com rollback; a partir daí, push publica.
6. App nativo: `react-native-mobile-app`, `mobile-release` (OTA configurado antes do 1º build) e `store-assets`.

Backend: `nestjs-api-baseline` desde o primeiro módulo (auth com Google + MFA e as duas populações, erros, rate limit, segredos); `postgres-jobs-webhooks` quando houver trabalho em background, webhook ou integração com provedor.

Opcionais: `nextjs-seo-i18n` em landing e site público (e i18n em qualquer painel com mais de um idioma); `llm-providers-mcp` quando o produto usa IA ou expõe ferramentas para agentes; `electron-desktop-release` para app desktop; `vector-db-pgvector` quando o backend precisa de similaridade semântica (memória de agente, dedup).

Antes do primeiro deploy numa máquina, cumpra os pré-requisitos das skills `docker-nginx-cloudflare-proxy` e `github-selfhosted-deploy` (token de deploy da Cloudflare, arquivos de segredos compartilhados, runners, regras de permissão). Com eles, o agente faz o deploy inteiro; sobra para quem opera só o `sudo` do runner, trocar nameservers no registrador, aprovar a remoção de registros DNS legados e as contas das lojas (Apple Developer, Play Console).

## Estrutura

```
.claude-plugin/        plugin.json + marketplace.json (instalação via /plugin)
skills/<nome>/
  SKILL.md             instruções (frontmatter name + description define quando a skill dispara)
  assets/              templates prontos para copiar (Dockerfile, compose, nginx, workflow, app Expo, shell, tokens)
  references/          material lido sob demanda (runner, CI, rollback, Let's Encrypt, OTA, lojas, auth, filas, SEO, pitfalls)
```

## Contribuir

Abra um PR com a skill nova em `skills/<nome>/SKILL.md`. Escreva o *porquê* de cada passo, não só o comando: as skills são lidas por um modelo que se sai melhor entendendo a intenção do que seguindo listas de MUST.
