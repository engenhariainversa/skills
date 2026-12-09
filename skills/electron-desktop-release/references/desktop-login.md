# Login do desktop pelo navegador, com deep link

O login (OAuth do Google, SSO, magic link) roda no navegador do sistema, onde a pessoa já está logada e o gerenciador de senhas funciona. O app nunca vê senha nem token do provedor.

## Fluxo

```
app                       navegador                         servidor
login() ─ nonce ─────────▶ /api/auth/<provedor>?client=desktop&state=<nonce>
                           (state do OAuth = "d_" + nonce)
                          ◀──────── consentimento do provedor ────────▶
                                                            callback: isDesktopOAuthState
                                                            createAuthCode(userId, "login", nonce)
                          ◀─ 200 página final (desktopReturnPage, deep link no corpo)
open-url / argv ◀─ <app>://auth?code=…&state=<nonce>  (JS, uma vez)
confere nonce, POST /api/v1/auth/token {code,state} ─────────▶ consumeAuthCode (UPDATE…RETURNING)
                                                    ◀───────── { token, expiresAt, user }
safeStorage(session.bin)
```

## Servidor (`assets/server/auth-codes.ts`, `assets/server/desktop-return.ts`)

- **Código de uso único**: 32 bytes aleatórios em base64url. Só o `sha256` vai para o banco. TTL de **60 s**: a troca acontece segundos depois.
- **Consumo atômico**: uma única `UPDATE auth_codes SET used_at = now() WHERE code_hash = $1 AND kind = $2 AND state = $3 AND used_at IS NULL AND expires_at > now() RETURNING user_id`. Dois pedidos com o mesmo código não passam os dois. Nada de `SELECT` e depois `UPDATE`.
- **State amarrado**: o código guarda o nonce do app; a troca exige o mesmo `state`. Um código vazado sem o nonce não serve.
- **Prefixo `d_` no state do OAuth**: o callback sabe que é o desktop mesmo sem cookie (que pode ter vencido durante o consentimento).
- **Troca**: `POST /api/v1/auth/token { code, state }` → bearer opaco (sessão do tipo `desktop`, 30 dias, hash no banco). Erro: 400 `invalid_code`.
- **Página final**, nunca redirect para `<app>://`:
  - um 302/307 para esquema próprio deixa a aba sem documento (fica no Google ou carregando);
  - a página dispara `location.href = deepLink` por JS **uma vez** (o Chrome recusa o segundo disparo sem gesto);
  - o botão "Abrir o app" aparece só se o navegador continua em foco 2,5 s depois ou recebe o foco de volta;
  - `history.replaceState` para `/api/desktop/done`: recarregar não repete o callback;
  - fecha a aba só depois que o foco saiu (não derruba o "Abrir <App>?" do navegador);
  - `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, CSP com nonce, nenhum recurso externo: o código só existe no corpo dessa resposta.
- O mesmo desenho serve para "conectar conta de terceiro" pelo desktop: termina em `<app>://connected?provider=…`, sem código (o servidor já gravou o token).

Next route handler ou controller do Nest: as funções devolvem `Response` padrão ou valores simples; no Nest, use `@Res()` e copie status, cabeçalhos e corpo.

## App (`assets/src/main/auth.ts`, `assets/src/main/deep-link.ts`)

- `login()` gera um nonce de 32 bytes, guarda com validade de 10 min (cobre o consentimento) e abre o navegador.
- `handleDeepLink(url)`:
  - `parseDeepLink` aceita `<app>://auth?…` e `<app>:auth?…`; esquema ou destino desconhecido → ignorado;
  - o nonce sai do mapa **antes** de qualquer `await` (uso único também no app);
  - já logado e sem pedido pendente → ignorado em silêncio: é o botão da página final repetindo o link;
  - nonce desconhecido ou vencido → erro legível ("não foi pedido por este app ou expirou").
- Entrada dos links:
  - macOS: `app.on("open-url")`, registrado no topo (pode chegar antes do `ready`);
  - Windows/Linux com o app fechado: `findDeepLink(process.argv)`;
  - Windows/Linux com o app aberto: `second-instance` (precisa de `requestSingleInstanceLock`).
  - Links que chegam antes do `auth` e da janela existirem vão para uma fila drenada depois do setup.
- Registro do esquema: `protocols` no electron-builder (o instalador registra); `app.setAsDefaultProtocolClient` no app empacotado; em dev só com `<APP>_REGISTER_PROTOCOL=1`, passando `process.execPath` e o caminho do app.
- 401 da API → `auth.expire()` → volta ao login. Falha do token de um **terceiro** (Google recusou o refresh) responde **409**, nunca 401: o cliente trata 401 como "sua sessão caiu" e desloga.
- Logout: `POST /api/v1/auth/logout` em melhor esforço e apaga a sessão local de qualquer jeito.

## Testes

- Unitário do servidor: código usado duas vezes (o segundo falha), vencido, `state` diferente, `kind` diferente, dois consumos em paralelo (só um passa).
- Unitário do app: nonce de uso único, link repetido logado é ignorado, link sem pedido dá erro, troca falhou mantém deslogado.
- e2e: `references/e2e.md` (`shell.openExternal` em stub + `app.emit("open-url")`).
- Página final: teste de rota (status 200, `no-store`, CSP, deep link escapado no HTML) e uma vez num navegador real de cada SO.
