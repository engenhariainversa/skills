# Subdomínio `m.`: versão mobile do painel

Quando o painel tem uma experiência própria para celular (o app Expo exportado para web, ou um SPA mobile), ela mora em `m.<dominio>` e o desktop em `app.<dominio>`. Quem chega no host errado é levado ao certo **pelo nginx do proxy**, nunca pelo app.

## Por que assim

- **Um lugar decide os dois sentidos.** Regra no app web e outra no SPA divergem na primeira mudança e viram laço.
- **Antes de qualquer HTML.** O redirect acontece antes do Next renderizar ou do bundle baixar.
- **Testável.** `test-redirects.sh` sobe o nginx de verdade com stubs e prova cada caso; roda na CI.
- **m. é um app separado**, com container próprio. O painel desktop não carrega peso de celular e vice-versa.

## Peças

| Arquivo | Vai para | O que faz |
|---|---|---|
| `assets/nginx/m-redirect.conf` | mesclado em `deploy/nginx/<app>.conf` | maps + server do desktop + server do m. |
| `assets/nginx/test-redirects.sh` | `deploy/nginx/test-redirects.sh` | testes com nginx real e stubs |
| `assets/mobile-web/nginx.conf` | `apps/mobile/web/nginx.conf` | servidor estático do SPA do m. |
| `VersionLink` / item "Versão mobile" do menu de perfil | shell | saída de emergência para a outra versão |

## A regra, em ordem

1. `?versao=desktop|mobile`: escolha explícita. Grava `<app>_version` por 1 ano no host que respondeu.
2. Cookie `<app>_version`: escolha anterior.
3. `Sec-CH-UA-Mobile` (`?1`/`?0`), quando o navegador manda. Mais confiável que o UA e já respeita "versão para computador" do Chrome no celular.
4. Regex de User-Agent. Tablet (iPad, Android sem "Mobile") conta como desktop: tela grande, painel completo.

Detalhes que o teste cobre:

- **302, só GET/HEAD.** 301 fica em cache no navegador para sempre e a escolha da pessoa deixa de valer. POST com corpo não sobrevive a redirect.
- **Query preservada** (`utm_*`, filtros).
- **Caminho traduzido** pelos maps `$<app>_m_path_to_m` / `$<app>_m_path_to_app`. Sem equivalente, vai para `/` do outro lado; vazio, não redireciona.
- **Nunca redireciona**: assets (`/_next/`, `/_expo/`, `/assets/`, qualquer arquivo com extensão), `/api/`, callbacks de auth (`/auth/`), `/health` e links de e-mail que só um dos lados atende (convite, verificação, troca de senha). Callback de OAuth redirecionado perde o `state`; link de e-mail aberto no celular precisa funcionar onde foi gerado.
- **Sem laço.** Redirect causado por cookie leva `?versao=<valor>` junto: o outro host grava o mesmo valor. Os dois hosts nunca discordam.
- **Cache honesto.** `Vary: User-Agent, Sec-CH-UA-Mobile, Cookie` e `Accept-CH: Sec-CH-UA-Mobile` nas páginas (não nos assets, que continuam cacheáveis por todo mundo).

## Variáveis e placeholders

`<app>` vira parte de nomes de variável do nginx e do cookie: minúsculas, só `[a-z0-9_]`. Prefixar as variáveis com o app evita `duplicate variable` quando dois apps no mesmo proxy usam o mesmo snippet. `$connection_upgrade` vem do `00-maps.conf` do proxy (skill `docker-nginx-cloudflare-proxy`).

## O app do m.

- **Expo**: `npx expo export -p web` (output `single`) gera `dist/`; o target `mobile-web` do Dockerfile copia para um nginx com `assets/mobile-web/nginx.conf`. É o mesmo app da loja rodando no navegador do celular (skill `react-native-mobile-app`). Módulo sem versão web (MMKV, SecureStore) precisa de `.web.ts` com fallback.
- **index.html `no-cache`, bundles `immutable`**: deploy novo aparece no próximo carregamento, e o bundle com hash nunca é baixado duas vezes.
- **Sessão**: cookie de sessão do `app.` é host-only e não vale no `m.`. O app mobile já usa token (Authorization), então loga de novo no primeiro acesso; não tente compartilhar cookie por `Domain=.<dominio>` sem pensar no CSRF de todos os subdomínios.
- **Link de volta**: no m., "Versão desktop" faz `window.location.assign('?versao=desktop')` (navegação de verdade, não do router).

## Ordem de deploy

Fazer fora de ordem manda gente do celular para um host que ainda não existe. Siga:

1. **Container do m.** no compose de produção (target `mobile-web`, `healthcheck`, rede `proxy`, sem `ports`). Suba e confira `docker exec <app>-mobile-web wget -qO- http://127.0.0.1:8080/health`.
2. **Server `m.<dominio>`** no `deploy/nginx/<app>.conf`, com a linha `if ($<app>_m_go_m)` do server desktop **ainda comentada**. O sentido m.→desktop pode ir junto: ninguém chega ao m. por acaso ainda.
3. **Ingress + CNAME** de `m.<dominio>` no túnel. Use os scripts da skill `docker-nginx-cloudflare-proxy` (`cf-tunnel-add.sh`, `cf-dns.sh`) ou a skill `cloudflare-tunnel-hostnames`. Se o painel está atrás de Cloudflare Access, ponha o `m.` na mesma aplicação do Access.
4. **CORS da API** inclui `https://m.<dominio>` (e WebSocket: a checagem de Origin também). Sem isso o SPA abre e toda chamada falha.
5. **Health de fora**: `curl -s -o /dev/null -w '%{http_code}\n' https://m.<dominio>/health` devolve 200 (atrás do Access, confira de dentro e pelo navegador logado).
6. **Só então** descomente o `if ($<app>_m_go_m)` do server desktop, rode `test-redirects.sh` (antes deste passo os checks de desktop→m. falham, e é esperado), faça o deploy.
7. Ligue o link "Versão mobile" no shell (`mobileVersionLink` no `AppShell`).

Voltar atrás: comente o `if` do desktop e faça deploy. Quem tem cookie `mobile` continua indo ao m. pelo link; o resto fica no desktop.

## CI

No job que builda as imagens de produção, depois do build: `bash deploy/nginx/test-redirects.sh`. Precisa só de docker e curl. Mudou um map de path? Mude o check correspondente no fim da seção do host.
