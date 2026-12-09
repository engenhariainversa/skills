# Skills — Engenharia Inversa

Skills do [Claude Code](https://code.claude.com) que capturam, passo a passo, como tirar um projeto do zero e colocar no ar num servidor próprio, tudo em Docker. Nasceram de projetos reais (landing page com formulário de voluntários e o monorepo da Engenharia Inversa) e servem de receita para os próximos.

| Skill | O que faz |
|---|---|
| [`nextjs-docker-bootstrap`](skills/nextjs-docker-bootstrap/SKILL.md) | Cria e roda um Next.js (App Router, TS, Tailwind, pnpm) **sem instalar Node na máquina**. Dockerfile multi-stage, compose com profiles `dev` (hot reload) e `prod` (standalone). |
| [`docker-nginx-cloudflare-proxy`](skills/docker-nginx-cloudflare-proxy/SKILL.md) | Um nginx como proxy reverso por domínio e Cloudflare Tunnel na entrada, sem abrir portas no roteador. Criação do proxy e inclusão de novos apps. **Pré-requisitos de Cloudflare** (token de deploy com escopo mínimo em `cloudflare.env`) e scripts por API: validação só leitura, ingress no túnel compartilhado com backup/diff/verificação dos outros sites e DNS que não apaga legado sem confirmação. |
| [`cloudflare-tunnel-hostnames`](skills/cloudflare-tunnel-hostnames/SKILL.md) | Hostname novo num túnel existente **pela CLI**: login do `cloudflared` na zona certa, ingress, CNAME via `tunnel route dns`, Access com allowlist de e-mails e validação de fora. |
| [`github-selfhosted-deploy`](skills/github-selfhosted-deploy/SKILL.md) | Push na `main` → runner self-hosted no servidor → `docker compose --profile prod up -d --build` → health check. Pré-requisitos da máquina (segredos compartilhados como `smtp.env`, permissões do Claude Code) e registro do runner por script, com um único bloco de sudo para a pessoa. |
| [`monorepo-setup`](skills/monorepo-setup/SKILL.md) | Monorepo pnpm workspaces + Turborepo (`apps/` + `packages/`): Next.js + NestJS GraphQL (code-first, **Subscriptions via WebSocket desde o dia 1**, guard único HTTP/WS) + Prisma compartilhados, client Apollo HTTP+WS em `@repo/graphql`, um Dockerfile multi-target, compose dev/prod e deploy com secrets. Inclui checklist para adicionar app/package e **regras para vários agentes em paralelo** (schema Prisma por domínio, CI de PR que sobe a imagem de produção, ordem de migrations). |
| [`nextjs-server-action-form`](skills/nextjs-server-action-form/SKILL.md) | Formulário com Server Action + `useActionState`, validação por campo, honeypot, persistência em JSON e teste por `curl`. |
| [`vector-db-pgvector`](skills/vector-db-pgvector/SKILL.md) | Busca por similaridade no próprio Postgres: imagem com pgvector (e variante com PostGIS), serviço de embeddings local (fastembed, CPU, 384 dim), Prisma com `Unsupported` + SQL cru, k-NN por cosseno, sweeper, calibração de limiar e dedup de conteúdo gerado por agente. |
| [`react-native-mobile-app`](skills/react-native-mobile-app/SKILL.md) | App Expo (SDK 57, RN 0.86) com expo-router em `apps/mobile`: layout só com NativeWind/Tailwind (tokens claro/escuro), estado só em zustand com MMKV + SecureStore, client de API com modo mock e contrato zod compartilhado, Jest em dois projetos e build no EAS. |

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

1. `nextjs-docker-bootstrap` (app único) ou `monorepo-setup` (landing + cms + api no mesmo repo): scaffold + Docker (dev e prod).
2. `nextjs-server-action-form`: se houver formulário.
3. `docker-nginx-cloudflare-proxy`: app na rede `proxy`, conf do nginx, hostname no túnel.
4. `github-selfhosted-deploy`: workflow + runner; a partir daí, push publica.

Opcionais: `vector-db-pgvector` quando o backend precisa de similaridade semântica (memória de agente, dedup); `react-native-mobile-app` quando há app nativo consumindo a API.

Antes do primeiro deploy numa máquina, cumpra os pré-requisitos das skills `docker-nginx-cloudflare-proxy` e `github-selfhosted-deploy` (token de deploy da Cloudflare, arquivos de segredos compartilhados, regras de permissão). Com eles, o agente faz o deploy inteiro; sobra para quem opera só o `sudo` do runner, trocar nameservers no registrador e aprovar a remoção de registros DNS legados.

## Estrutura

```
.claude-plugin/        plugin.json + marketplace.json (instalação via /plugin)
skills/<nome>/
  SKILL.md             instruções (frontmatter name + description define quando a skill dispara)
  assets/              templates prontos para copiar (Dockerfile, compose, nginx, workflow, app Expo)
  references/          material lido sob demanda (runner, Let's Encrypt, rollout do pgvector, EAS)
```

## Contribuir

Abra um PR com a skill nova em `skills/<nome>/SKILL.md`. Escreva o *porquê* de cada passo, não só o comando: as skills são lidas por um modelo que se sai melhor entendendo a intenção do que seguindo listas de MUST.
