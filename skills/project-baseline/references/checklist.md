# Checklist de premissas

Uma linha por premissa. **Detectar** é heurística para começar (grep, `ls`); quando não decide, abra o arquivo e julgue. As seções estão na ordem em que as peças dependem umas das outras. Uma seção inteira que não se aplica (sem app mobile, sem subdomínio m.) sai como N/A.

Prioridade: **P0** quebra produção, perde dado ou é recusado na loja · **P1** padrão do kit · **P2** melhoria.

## 1. Processo e repositório

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| `CLAUDE.md` com o processo do agente (segue spec → plano → produção; para só em decisão de produto nova ou bloqueio real; deploy quebrado = investigar e corrigir; usar o que a máquina já tem) e regras da casa (`docker info` antes de docker, `pnpm --filter`) | `grep -n "decisão de produto\|docker info" CLAUDE.md` | P1 | monorepo-setup |
| Lições e decisões, um arquivo por item, com README do formato | `ls docs/lessons/README.md docs/decisions/README.md` | P1 | monorepo-setup |
| `.env.example` cobre toda variável usada | `${VAR}` dos compose e `process.env.X` vs `.env.example` | P1 | monorepo-setup |
| Prettier e ESLint com config real, rodando na CI | `ls .prettierrc* apps/*/eslint.config.*`; `grep lint .github/workflows/*` | P2 | monorepo-setup |

## 2. Monorepo, Docker e banco

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Todo `apps/*/package.json` copiado no stage `deps` do Dockerfile | `for p in apps/*/package.json; do grep -q "$p" Dockerfile \|\| echo "falta $p"; done` | P0 | monorepo-setup |
| App mobile fora do install da imagem | `grep 'filter "!mobile"' Dockerfile` | P1 | monorepo-setup |
| `NEXT_PUBLIC_*` como `ARG` sem default, build falha se vazia | `grep -n "ARG NEXT_PUBLIC\|test -n" Dockerfile` | P1 | monorepo-setup |
| `next build` com `NODE_ENV=production`; standalone copia `public/` e `.next/static`; `public/` com arquivo versionado | Dockerfile; `git ls-files apps/*/public` | P1 | nextjs-docker-bootstrap |
| Runtime não-root; `GIT_SHA`/`BUILD_TIME` na imagem | `grep -n "^USER\|ARG GIT_SHA" Dockerfile` | P2 | nextjs-docker-bootstrap |
| Compose de produção recusa subir sem segredo (`${VAR:?}`) | `grep -c ':?' docker-compose.yml` | P0 | monorepo-setup |
| Healthcheck em **todos** os serviços (sem ele, `--wait` só espera "running") | serviços do compose vs `grep -c healthcheck:` | P0 | monorepo-setup |
| Overlay por ambiente: `name:` fixo, `container_name`, rede `proxy`, `ports: !reset []` | `grep -l '!reset' docker-compose.*.yml` | P1 | monorepo-setup |
| Check de migrations na CI (editada/apagada, nome, ordem contra a main) | `grep -rn "check-migrations\|migrate:lint" .github` | P0 | monorepo-setup |
| `db push` desabilitado; migrations só aditivas (expand/contract) | `grep db:push packages/database/package.json` | P1 | monorepo-setup |
| Turbo: `^build` em typecheck/test/codegen; env de teste com `passThroughEnv` | `turbo.json` | P1 | monorepo-setup |
| Postgres em UTC; porta de dev por variável (um banco por worktree) | `grep -n "timezone=UTC\|_PORT" docker-compose*.yml` | P1 | monorepo-setup |
| `instrumentation.ts` com guard de `NEXT_RUNTIME` | `grep -c NEXT_RUNTIME apps/*/src/instrumentation.ts` | P2 | nextjs-docker-bootstrap |

## 3. Design system

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Tokens semânticos claro/escuro numa fonte única (`packages/brand`), consumida por web e mobile | `ls packages/brand/src/tokens.ts`; cor definida dentro de `apps/` | P0 | web-design-system |
| Nenhuma cor solta (hex/rgb ou paleta crua do Tailwind fora do brand), com teste que acusa | teste `no-loose-colors`; `grep -rnE "#[0-9a-fA-F]{6}\|(bg\|text)-(gray\|blue\|red)-[0-9]" apps packages/ui` | P0 | web-design-system |
| `theme.css` gerado ou testado em paridade com os tokens; contraste AA testado | teste no `packages/brand` | P1 | web-design-system |
| Componentes shadcn/ui (Radix) num pacote `packages/ui` tematizado; sem controle nativo (`<select>`, `window.confirm`) | `ls packages/ui/components.json`; `grep -rnE "<select\|window\.confirm" apps` | P1 | web-design-system |
| Tema por cookie lido no layout server (sem flash) | `grep -n "cookies()" apps/*/app/layout.tsx`; ausência de tema em `localStorage` | P1 | web-design-system |
| Escuro é o tema padrão (`:root` escuro, `parseTheme` sem cookie devolve `dark`), com opções escuro, claro e sistema no menu de perfil; mobile idem | `grep -n "defaultScheme\|DEFAULT" packages/brand/src/tokens.ts packages/ui/src/lib/theme.ts`; `grep -rn "'dark'" apps/mobile/src/ui/theme-preference.ts` | P1 | web-design-system, react-native-mobile-app |
| Fontes locais, nunca `next/font/google` (quebra o build em Docker) | `grep -rn "next/font/google" apps packages` vazio | P0 | web-design-system |
| Direção visual: destaque só em ação, vermelho só em erro, sem sombras, sem badges genéricos, fonte fora do padrão de IA | `docs/brand.md` + revisão do catálogo | P2 | web-design-system |
| Catálogo `/dev/components` (tema e papel por query, `notFound` em produção) | `ls apps/*/app/**/dev/components/page.tsx` | P2 | web-design-system |

## 4. Shell das SPAs (obrigatório em todo painel: app, CMS, admin)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Todos os painéis usam o mesmo shell compartilhado (admin incluso) | `grep -rl "AppShell" apps/*/app/**/layout.tsx` cobre todo app com painel | P0 | spa-app-shell |
| CMS/admin é app próprio da população staff: sessão `<app>_staff`, login só Google + código, sem cadastro, `/sem-acesso`, nav filtrado por `staffMe.permissions` | `grep -rn "cookiePrefix" apps/*/lib/session.ts`; `grep -rn "staffMe" apps/` | P0 | spa-app-shell, nestjs-api-baseline |
| Sidebar recolhível em ícones, estado em cookie lido no server, Ctrl/Cmd+B, Sheet abaixo de `lg` | `grep -rn 'collapsible="icon"'`; layout lê o cookie da sidebar | P1 | spa-app-shell |
| Navbar (topbar) na altura da logo: título à esquerda, descrição curta embaixo em cor secundária (some em tela estreita), ações principais à direita; nada de menu no topo | `topbar.tsx`, `page-bar.tsx` com `description`; revisão em 375 px e em desktop | P1 | spa-app-shell |
| Toda página (app e admin) declara título, descrição e ações num lugar só (`header` → `<PageBar>` + `metadata`), com o mesmo título no `document.title` | `grep -rL "export const metadata\|generateMetadata" apps/*/app/**/page.tsx` dentro do shell vazio; `withoutTitle` do `auditPageBars` | P0 | spa-app-shell |
| Conteúdo sem `<h1>`: começa direto em filtros, tabela ou formulário — com teste que acusa `<h1>` (e `as="h1"`) no conteúdo | `page-bar.test.ts` / `auditPageBars` (`withoutBar`, `looseH1`) | P0 | spa-app-shell |
| Página de detalhe mostra o item na navbar com trilha curta ("Lista / Item") ou botão voltar | `parents` nas `<PageBar>` de `[id]/page.tsx` | P2 | spa-app-shell |
| Conteúdo 100% de largura (`w-full min-w-0`, sem `max-w` no `main`) | `grep -n "max-w" packages/ui/src/shell/app-shell.tsx` vazio | P1 | spa-app-shell |
| Perfil no rodapé da sidebar (tema, idioma, sair) | `grep -rn SidebarFooter packages/ui/src/shell` | P2 | spa-app-shell |
| Nav como dado (`{href,label,icon}` em grupos), ativo por prefixo | `apps/*/app/**/nav.ts` | P2 | spa-app-shell |

## 5. Subdomínio m. (quando há versão mobile web)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Redirecionamento por dispositivo no nginx do proxy (não no app): celular no desktop → m., desktop no m. → desktop | `grep -n "http_user_agent\|arg_versao" deploy/nginx/*.conf`; nada de UA sniffing em `middleware.ts` | P0 | spa-app-shell |
| Escape hatch `?versao=` + cookie; 302 só em GET/HEAD; query preservada; exclui assets, API, auth, links de e-mail, `/health` | checks do `test-redirects.sh` | P1 | spa-app-shell |
| `Vary`/`Accept-CH` (ou `Cache-Control: private`) nas respostas que redirecionam | `grep -n "Vary\|Accept-CH" deploy/nginx/*.conf` | P1 | spa-app-shell |
| Teste dos redirects com nginx real na CI | `grep -rn test-redirects .github/workflows` | P1 | spa-app-shell |
| m. em container próprio (`index.html` no-cache, bundles immutable, `/health`) | `apps/mobile/web/nginx.conf`; target `mobile-web` | P1 | spa-app-shell |
| CORS da API inclui a origem m.; sentido desktop → m. só ligado depois de `m./health` responder de fora | config de CORS; `deploy.yml` | P0 | spa-app-shell |
| Link visível "Versão desktop / Versão mobile" | `grep -rn "versao=" apps packages` | P2 | spa-app-shell |

## 6. Proxy, túnel e Cloudflare

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Vhost versionado no repo do app e instalado pelo deploy (`cmp` → `nginx -t` → reload) | `ls deploy/nginx/*.conf`; `grep install-vhost .github/workflows/deploy.yml` | P0 | docker-nginx-cloudflare-proxy |
| Upstream por variável + `resolver 127.0.0.11` (container recriado não exige reload) | `grep -n "resolver 127.0.0.11\|proxy_pass http://\$" deploy/nginx/*.conf` | P0 | docker-nginx-cloudflare-proxy |
| IP do cliente só de `CF-Connecting-IP` e `trust proxy` de 1 hop | `grep -n http_cf_connecting_ip deploy/nginx/*.conf`; `TRUST_PROXY` | P0 | docker-nginx-cloudflare-proxy |
| App nunca responde 502/504 (a Cloudflare troca pela página dela): usa 422/503 | mapeamento de erros da API | P1 | docker-nginx-cloudflare-proxy |
| `map $connection_upgrade` uma vez por servidor | `grep -c 'map \$http_upgrade'` no proxy = 1 | P1 | docker-nginx-cloudflare-proxy |
| SSR chama a API pela rede do compose, não pela borda | `API_INTERNAL_URL` ou equivalente | P1 | docker-nginx-cloudflare-proxy |
| API e rotas do app mobile fora do Access (ou `options_preflight_bypass`) | config do Access | P1 | cloudflare-tunnel-hostnames |
| Hostname novo por script idempotente, com backup da config do túnel | `cf-host-up.sh` ou equivalente | P2 | cloudflare-tunnel-hostnames |

## 7. Deploy

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Push na `main` publica em produção (tag `vX.Y.Z` só como variante); `concurrency` sem cancelar | `deploy.yml`: `on.push.branches`, `cancel-in-progress: false` | P0 | github-selfhosted-deploy |
| `.env` fora do checkout, gerado/completado no servidor de forma idempotente; segredo não passa pelo GitHub; `env` no nível do job | `ensure-env.sh`; `grep ENV_FILE deploy.yml` | P0 | github-selfhosted-deploy |
| Backup (`pg_dump`) antes da migration | `grep -n pg_dump .github/workflows/deploy.yml` | P1 | github-selfhosted-deploy |
| Migration em container avulso **antes** de recriar os serviços | `run --rm` antes de `up -d` | P0 | github-selfhosted-deploy |
| `up -d --wait` + health de dentro do container e por `Host:` no proxy local + smoke | `grep -n "\-\-wait\|exec -T\|-H \"Host:" deploy.yml` | P0 | github-selfhosted-deploy |
| Rollback automático para `:previous`, testável por `workflow_dispatch` (`force_healthcheck_failure`) | `grep -n ":previous\|force_healthcheck_failure" deploy.yml` | P0 | github-selfhosted-deploy |
| Drift check das migrations depois do deploy | `migrate:check` | P1 | github-selfhosted-deploy |
| Blue-green (variante, quando a queda do recreate não é aceitável) | `blue-green.sh` | P2 | github-selfhosted-deploy |

## 8. CI

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Check obrigatório é um agregador `ci` (`if: always()`); nenhum filtro `paths` em `pull_request` | job `ci` com `needs`; ausência de `paths:` | P0 | github-selfhosted-deploy |
| Job que builda as imagens de produção, sobe com banco vazio e espera `/health` (CI verde ≠ boot bom) | job `images`/`production-images` | P0 | github-selfhosted-deploy |
| Runners de CI separados do runner de deploy; systemd slice + `--cgroup-parent` | labels `<app>-ci` vs `deploy`; `grep cgroup-parent` | P1 | github-selfhosted-deploy |
| Postgres de serviço em porta aleatória | `ports: ['5432']` + `job.services.postgres.ports` | P1 | github-selfhosted-deploy |
| Store pnpm local, `dest` do pnpm por runner, sem cache `gha`; `TURBO_CACHE_DIR` fora do checkout | `grep -n "npm_config_store_dir\|tool_cache\|TURBO_CACHE_DIR" .github` | P2 | github-selfhosted-deploy |
| `actionlint` com os labels; scripts chamados com `bash script.sh` | `.github/actionlint.yaml` | P2 | github-selfhosted-deploy |

## 9. App mobile

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Expo + expo-router, NativeWind com os tokens do brand, zustand + MMKV, SecureStore para segredo | `apps/mobile/package.json` | P1 | react-native-mobile-app |
| Login com Google nativo (id_token para a API) + tela do código de MFA; aparelho confiável no SecureStore | `grep -rn "google-signin\|signInWithGoogleIdToken\|verifyMfaCode" apps/mobile/src` | P1 | react-native-mobile-app |
| Dependências de bundle declaradas no app (pnpm estrito): `babel-preset-expo`, `react-native-css-interop` | `apps/mobile/package.json` | P0 | react-native-mobile-app |
| CI roda typecheck, testes e um bundle de release | `grep -n "expo export" .github/workflows` | P1 | react-native-mobile-app |
| Canal de push Android criado antes do prompt; token re-registrado; `DeviceNotRegistered` apaga | `grep -rn setNotificationChannelAsync apps/mobile` | P1 | react-native-mobile-app |
| RNTL com `await`; seletor zustand de objeto/array com `useShallow` | `grep -rnE "^\s+fireEvent\." apps/mobile --include=*.test.tsx` | P2 | react-native-mobile-app |

## 10. Publicação do app

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| OTA em servidor próprio, manifest assinado, configurado **antes** do 1º build | `app.config.*` com `updates.url` e `codeSigningCertificate` | P0 | mobile-release |
| Build local por script (sem EAS), perfis num arquivo, `EXPO_NO_DOTENV`, Metro limpo, URL da API conferida no binário | `scripts/profiles.mjs`, `bundle-env`; `ls apps/mobile/eas.json` | P0 | mobile-release |
| Credenciais fora do repo; `.gitignore` bloqueia `*.p8 *.jks *.pem` | `git ls-files \| grep -E "\.(jks\|p8\|keystore)$"` vazio | P0 | mobile-release |
| `runtimeVersion` por fingerprint | `grep -n fingerprint apps/mobile/app.config.*` | P1 | mobile-release |
| OTA de produção só a partir de tag e worktree limpa; canais staging/production | `ota-publish` | P1 | mobile-release |
| `buildNumber`/`versionCode` explícitos e crescentes; versão da ficha = versão do build | `app.json` | P1 | mobile-release |
| Excluir conta dentro do app + âncora na política (Apple 5.1.1(v), Play) | rota de exclusão; `#excluir-conta` | P0 | mobile-release |
| Sign in with Apple quando há login social | `expo-apple-authentication` | P0 | mobile-release |
| Ciclo de vida UIScene (iOS 27/Xcode 27) | `plugins/with-scene-lifecycle` | P0 | mobile-release |
| Conta ou código de revisão para a loja | revisão do backend/admin | P1 | mobile-release |
| Ficha da loja versionada e sincronizada por API (dry-run) | `apps/mobile/store/listing.json` | P2 | mobile-release |

## 11. Assets

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Ícone, splash e adaptive (com monochrome) gerados por script a partir do SVG da marca, nomes e tamanhos fixos | script em `scripts/store-assets`; `android-icon-monochrome.png` | P1 | store-assets |
| Screenshots e capas por script nos tamanhos oficiais, sem alfa, validados | `manifest.json`; `validate.mjs` | P1 | store-assets |
| Página no admin (só papel admin) para baixar os assets: prévia, arquivo a arquivo e zip | rota de assets com checagem de papel | P1 | store-assets |
| Web: `icon.svg`, `apple-icon` e `opengraph-image` gerados do SVG | `ls apps/*/app/{icon.svg,apple-icon.tsx,opengraph-image.tsx}` | P2 | store-assets |
| Logo em e-mail como PNG inline (`cid:`), nunca SVG ou data URI | `grep -rn "cid:\|data:image/svg" apps/*/src/**/mail*` | P2 | store-assets |

## 12. Backend: segurança e base (quando há API)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Usuários do produto (app, m., mobile) e da equipe (CMS, admin) em populações separadas: tabelas (`User` × `StaffUser`), segredo JWT e `aud`, guards, matriz de permissões; admin não é papel do `User` | `grep -n "model StaffUser" packages/database/prisma`; `grep -rn "STAFF_JWT_SECRET" apps/*/src/config` | P0 | nestjs-api-baseline |
| Teste prova que token do app é recusado no staff e vice-versa; mutation de staff sem `@StaffCan` reprova | `ls apps/*/src/auth/realm.spec.ts`; `grep -n StaffCan apps/*/src/permissions/permissions.spec.ts` | P0 | nestjs-api-baseline |
| Login com Google verificado no servidor (PKCE S256 + state + nonce na web; id_token com audiência conferida no mobile), vínculo por `sub` e só com `email_verified` | `grep -rn "code_challenge\|verifyIdToken\|googleSub" apps/ packages/` | P0 | nestjs-api-baseline |
| MFA por código de e-mail depois do Google: staff sempre; app em aparelho novo (ou sempre); código amarrado a challenge, 5 tentativas, teto por hora | `grep -rn "challengeHash\|APP_MFA" apps/*/src packages/database` | P0 | nestjs-api-baseline |
| Staff só por convite, sessão curta, último admin protegido; login nunca cria membro | `grep -rn "STAFF_NOT_INVITED" apps/*/src` | P1 | nestjs-api-baseline |
| Primeiro acesso por `/setup`: `GET /setup/status` (`required` só com a equipe vazia) e o admin redirecionando nos dois estados; `POST /setup` com `SETUP_TOKEN` de uso único (env, ou gerado no boot e impresso uma vez no log), comparação em tempo constante, allowlist opcional `STAFF_BOOTSTRAP_EMAILS`, throttle, transação com lock + marca única (corrida cria um só admin, papel mais alto) e 410 para sempre depois; evento na auditoria da equipe; testes de status, token errado, e-mail fora da lista, corrida, fechado e redirect | `ls apps/*/src/setup/setup.controller.ts apps/*/test/setup.e2e-spec.ts`; `grep -rn "setupRedirect\|model StaffSetup" apps packages` | P1 | nestjs-api-baseline, spa-app-shell |
| Nenhum seed cria admin nem demo em produção: `db:seed` só com papéis e configurações, demo em `db:seed:dev` (que recusa produção) | `grep -rln "staffUser\|role: 'admin'" packages/database/prisma/seed*.ts`; `grep db:seed:dev .github/workflows/*` (não pode aparecer) | P1 | monorepo-setup |
| Runbook do primeiro deploy cita o `/setup` e de onde vem o `SETUP_TOKEN` (`.env` do servidor ou log da API) | `grep -rn "SETUP_TOKEN" deploy/ docs/ README.md` | P1 | github-selfhosted-deploy |
| Google falso para dev/e2e, recusado em produção pelo env | `grep -rn "AUTH_GOOGLE_FAKE" apps/*/src/config` | P2 | nestjs-api-baseline |
| Refresh token opaco, só hash no banco, rotação atômica e reuso revoga a família | `grep -rn "revokedAt\|familyId" apps/*/src/auth` | P0 | nestjs-api-baseline |
| Códigos e tokens de uso único (login, verificação, reset) com hash, TTL e consumo atômico (`updateMany` condicional); reset não revela se o e-mail existe | `grep -rn "usedAt\|consumedAt" apps/*/src` | P0 | nestjs-api-baseline |
| Redirect pós-login sanitizado (`safeNext`) e `Location` relativo em route handler | `grep -rn "safeNext\|next=" apps/*/` | P0 | nestjs-api-baseline |
| Chaves de API e tokens de integração guardados só como hash, exibidos uma vez | `grep -rn "sha256" apps/*/src/*key*` | P0 | nestjs-api-baseline |
| Segredos de terceiros cifrados em repouso (AES-256-GCM) com versão de chave e rotação | `grep -rn "aes-256-gcm" apps/*/src` | P0 | nestjs-api-baseline |
| Rate limit na aplicação além do nginx, com IP real só de header confiável | `@nestjs/throttler` ou limiter próprio; `grep -rn "x-forwarded-for" apps/*/src` | P1 | nestjs-api-baseline |
| Permissões numa matriz única, com teste que exige guard em toda mutation; outro tenant recebe NOT_FOUND | `grep -rn "PERMISSIONS\|@Can(" apps/*/src` | P1 | nestjs-api-baseline |
| Catálogo de códigos de erro estáveis (nunca frase), GraphQL mascarando o inesperado, `X-Request-Id` validado | `grep -rn "ERROR_CODES\|formatError" apps/*/src` | P1 | nestjs-api-baseline |
| Env validado no boot (zod) | `grep -rn "z.object" apps/*/src/config` | P1 | nestjs-api-baseline |
| E-mail atrás de uma porta, SMTP opcional (sem SMTP só loga), Mailpit no dev | `grep -rn "nodemailer\|mailpit" apps/*/src docker-compose*.yml` | P1 | nestjs-api-baseline |
| Upload valida o tipo pelos bytes, limite igual ao do nginx, sem path traversal | `grep -rn "magic\|sniff" apps/*/src` | P1 | nestjs-api-baseline |
| Smoke do DI (AppModule compila) e do schema GraphQL sem banco; e2e recusa banco que não termina em `_test` | `ls apps/*/src/app.module.spec.ts`; `grep -rn "_test" apps/*/test` | P1 | nestjs-api-baseline |
| Auditoria de ações sensíveis com metadata sanitizada | `grep -rn "audit" apps/*/src` | P2 | nestjs-api-baseline |

## 13. Jobs e integrações (quando há trabalho em background, webhook ou provedor externo)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Fila com claim seguro entre workers (`SKIP LOCKED` ou UPDATE condicional), backoff e limite de tentativas | `grep -rn "SKIP LOCKED\|claimedAt" apps/*/src` | P0 | postgres-jobs-webhooks |
| Job com efeito externo não repete depois de travar (vira `failed`, não volta à fila) | leitura do worker | P0 | postgres-jobs-webhooks |
| Webhook recebido: assinatura sobre o corpo cru, evento persistido, estado buscado no provedor, idempotente por unique | `rawBody`; `@@unique` com o id do provedor | P0 | postgres-jobs-webhooks |
| Fetch de URL do usuário com anti-SSRF (IP fixado após a checagem, sem redirect, timeout total) | `grep -rn "BlockList\|lookup" apps/*/src` | P0 | postgres-jobs-webhooks |
| Webhook enviado: outbox na transação, assinatura com timestamp, retentativa por classe de erro | `grep -rn "outbox\|whsec_\|v1=" apps/*/src` | P1 | postgres-jobs-webhooks |
| `Idempotency-Key` em POST de API pública | `grep -rni "idempotency-key" apps/*/src` | P1 | postgres-jobs-webhooks |
| Versão de API externa fixada em toda chamada | header de versão no cliente do provedor | P1 | postgres-jobs-webhooks |
| Worker desligável por env e `drain()` nos testes | `grep -rn "_DISABLED\|drain(" apps/*/src` | P2 | postgres-jobs-webhooks |

## 14. Site público: SEO, i18n e analytics (landing, blog, site)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| `robots.ts` e sitemap (`sitemap.ts` ou índice em `sitemap.xml/route.ts`) com `lastmod` real | `ls apps/*/app/robots.ts apps/*/app/sitemap.ts apps/*/app/sitemap.xml/route.ts` | P1 | nextjs-seo-i18n |
| Canonical, hreflang (com `x-default`) e JSON-LD num `@graph` | `grep -rn "alternates\|application/ld+json" apps/*/app` | P1 | nextjs-seo-i18n |
| Analytics só depois do consentimento; recusar apaga os cookies | `grep -rn "consent" apps/*/` | P0 | nextjs-seo-i18n |
| Página com dado de API externa não vira 500 quando a API cai (última resposta boa) | leitura do fetch da página | P1 | nextjs-seo-i18n |
| i18n com teste de paridade de chaves entre idiomas | `grep -rln "next-intl" apps/*/package.json`; teste de catálogo | P1 | nextjs-seo-i18n |
| Teste do HTML pré-renderizado (texto principal sem JS, um `<h1>`) | config de vitest sobre `.next/server/app` | P2 | nextjs-seo-i18n |
| `llms.txt` publicado | `ls apps/*/app/llms.txt` | P2 | nextjs-seo-i18n |

## 15. IA e MCP (quando o produto usa LLM ou expõe ferramentas a agentes)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| Provedor atrás de uma interface, escolhido por env, com fake para dev e testes | `grep -rn "LLM_FAKE\|_PROVIDER" apps/*/src packages/*/src` | P1 | llm-providers-mcp |
| Classificador único de erro do provedor (repetir, pausar, falhar) respeitando `retry-after` | `grep -rn "retry-after" apps/*/src packages/*/src` | P1 | llm-providers-mcp |
| Custo registrado por chamada | tabela ou log de uso por chamada | P2 | llm-providers-mcp |
| Servidor MCP com token, rate limit e escopos antes da ferramenta | `grep -rn "McpServer" apps/*/src` | P1 | llm-providers-mcp |

## 16. App desktop (quando há Electron)

| Premissa | Detectar | P | Skill |
|---|---|---|---|
| IPC valida payload e remetente; sessão cifrada pelo chaveiro do sistema | `grep -rn "senderFrame\|safeStorage" apps/desktop/src` | P0 | electron-desktop-release |
| Login pelo navegador com código de uso único e deep link | `setAsDefaultProtocolClient` | P1 | electron-desktop-release |
| Release versionada com `SHA256SUMS` e troca atômica do `latest` | script de publish | P1 | electron-desktop-release |
| Auto-update servido pelo próprio servidor | `electron-updater` com provider `generic` | P1 | electron-desktop-release |
| Mac assinado (ad-hoc no mínimo) e verificado na CI | `codesign --verify` no workflow | P0 | electron-desktop-release |
