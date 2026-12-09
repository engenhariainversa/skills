# Por que cada decisão

Contexto para adaptar sem quebrar. Leia quando for desviar do template.

- **pnpm workspaces em vez de npm/yarn**: `workspace:*` + store com hardlinks deixa `node_modules` pequeno e o `--filter` resolve dependências entre pacotes na ordem certa. É o que o Turborepo espera.
- **Turborepo só para orquestrar**: `turbo run build` respeita `dependsOn: ["^build"]` (constrói `@repo/database` antes do backend). `dev` com `cache: false, persistent: true` porque servidores de dev não terminam. Sem cache remoto: o build de produção acontece no Docker, onde o cache é por camada.
- **Um Dockerfile multi-target em vez de um por app**: os stages `base`/`deps`/`source` são compartilhados, então o `pnpm install` roda uma vez para os três apps e o compose só muda o `target`. Um Dockerfile por app duplicaria o stage de deps e triplicaria o tempo de build.
- **`deps` copia `packages/` inteiro mas só o `package.json` dos apps**: packages são pequenos e mudam junto com dependências; apps têm o grosso do código e mudariam a camada de install a cada commit.
- **`openssl` no alpine**: o engine do Prisma linka contra ele; sem isso o `prisma generate` falha com erro pouco claro.
- **`@repo/database` com `dist/`, o resto como fonte**: NestJS compila com `tsc` para CommonJS e não transpila dependências; Next.js transpila via `transpilePackages`. Compilar só o que precisa mantém o hot reload simples nos apps Next.
- **`db:push` bloqueado**: em time, alguém rodando `push` deixa o banco de produção diferente do histórico de migrations. O `db:migrate:check` no pipeline pega quem passou por cima.
- **Migrations num passo do deploy, não no boot do backend**: `docker compose run --rm backend ... db:migrate:deploy` antes de recriar os containers. Migration quebrada para o deploy com a versão antiga no ar; no boot, viraria container reiniciando em loop, e com réplicas duas instâncias disputariam a mesma migration. Em dev continua no boot, por conveniência.
- **`NEXT_PUBLIC_*` como build args**: o Next embute essas variáveis no bundle do cliente no `next build`. Passar só como `environment` em runtime não tem efeito no browser.
- **Credenciais de dev fixas no compose de dev e no `.env.example`**: elimina o "copia o .env de alguém". Produção usa `${VAR:?}` para falhar cedo se um secret faltar.
- **`.env` de produção gerado no servidor, fora do checkout**: o `actions/checkout` faz `git clean` e apagaria um `.env` dentro dele; gerar no servidor (idempotente, `chmod 600`) mantém os segredos fora do GitHub. Como: skill `github-selfhosted-deploy`.
- **Healthcheck em todos os serviços, em Node puro**: sem healthcheck, `up --wait` e `depends_on: service_healthy` só esperam "running". As imagens não trazem `curl`/`wget` garantidos; `fetch` e `net.createConnection` estão sempre no Node.
- **Next em `output: standalone`**: a imagem leva só os arquivos rastreados, sem o `node_modules` inteiro. Exige `outputFileTracingRoot` na raiz do monorepo e copiar `public/` e `.next/static` à mão.
- **`NEXT_PUBLIC_*` obrigatórias no build** (`ARG` sem default + `test -n`): default de localhost gera imagem que só falha no navegador do usuário.
- **Runtimes como `USER node`**: processo comprometido não é root no container. O pnpm vem de `npm install -g` porque o corepack guardaria o binário no HOME do root.
- **Overlay por ambiente com `name` fixo**: o nome do projeto deixa de depender da pasta do checkout; sem isso outro checkout sobe uma stack paralela com volumes vazios.
- **Volumes de dev só nas pastas de código**: montar `.:/app` esconderia o `node_modules` e o `dist` gerados na imagem, e o `node_modules` do host (se existir) seria de outro SO.
- **Schema Prisma em pasta, módulo Nest por domínio, exports por subcaminho, decisões por card**: com vários agentes no repo, todo arquivo que cresce a cada feature vira conflito garantido. Arquivo por domínio troca conflito de texto por arquivos novos que o git junta sozinho.
- **CI de PR monta as imagens de produção e sobe o backend**: typecheck e lint passam com provider Nest sem registro e com dependência que só existe hoisted no dev. O boot da imagem de produção é o teste que pega os dois, e precisa acontecer antes do merge, não no deploy.
- **CI nunca no runner de deploy**: o CI sobe uma stack inteira; no runner de produção brigaria por portas, nomes e CPU com os containers no ar. O template usa runner hospedado; runners self-hosted dedicados ao CI: skill `github-selfhosted-deploy`.
- **Lições e decisões um arquivo por item** (`docs/lessons/`, `docs/decisions/`): o próximo agente acha o erro por `grep` antes de depurar, e PRs paralelos não disputam o mesmo arquivo.
- **Postgres por worktree e em UTC**: porta compartilhada entre worktrees faz um teste rodar no banco do outro; fuso local faz `now()` divergir de `timestamp` gravado em UTC.
- **Ordem de migration checada no CI** (`check-migrations.mjs`): o Prisma aplica por ordem de nome. Migration de uma branch velha com timestamp anterior à última da `main` é aplicada fora de ordem (ou pulada em quem já está à frente) e só quebra em produção.
