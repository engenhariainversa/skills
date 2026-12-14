# Autenticação

Assets: `assets/apps/backend/src/auth/`, `assets/apps/backend/src/staff-auth/`, `assets/packages/database/prisma/models/{auth,staff}.prisma`.

## Padrão de todo projeto novo

1. **Duas populações, nunca misturadas** (`auth/realm.ts`):

   | | `app` (produto: web, m., mobile) | `staff` (CMS, admin) |
   |---|---|---|
   | Tabelas | `User`, `LoginCode`, `RefreshToken`, `TrustedDevice` | `StaffUser`, `StaffLoginCode`, `StaffRefreshToken` |
   | Segredo do JWT | `JWT_SECRET` | `STAFF_JWT_SECRET` (o env recusa igual ao do app) |
   | `aud` | `app` | `staff` |
   | Access / sessão | 15 min / 30 dias renovando | 10 min / 12 h fixas (a família herda o prazo do login) |
   | Guard | `SessionGuard` → `req.user` | `StaffGuard` → `req.staff` (relê o membro no banco a cada request) |
   | Permissões | `PERMISSIONS` + `@Can` | `STAFF_PERMISSIONS` + `@StaffCan` |
   | Cookies no Next | `<app>_*` | `<app>_staff_*` |
   | Login | Google (+ código em aparelho novo) ou só código por e-mail | Google + código por e-mail, sempre |
   | Cadastro | livre | só convite; primeiro admin por `STAFF_BOOTSTRAP_EMAILS` |

   A mesma pessoa pode ter as duas contas (mesmo e-mail): são contas diferentes, com sessão, MFA e papel próprios. Nenhuma FK liga um lado ao outro.

   **Por quê**: com uma tabela só e um papel `ADMIN`, todo token do app de quem é admin abre o admin, e um guard que esqueceu de conferir o papel abre para todos. Com segredo e `aud` separados, o token do app não passa nem na assinatura do lado do staff. Os projetos que separaram só por papel ou só por `kind` tinham exatamente esse buraco.

2. **Google é o login principal**, verificado no servidor (`auth/google-oidc.ts`): web com PKCE (S256) + state + nonce, a API troca o code (o client secret só mora nela) e confere assinatura, emissor, audiência, validade, `email_verified` e o nonce. Mobile nativo manda o id_token do SDK (audiência = client ids nativos).

3. **MFA por e-mail depois do Google** (`auth/code-challenges.ts`): código de 6 dígitos para o e-mail da conta, amarrado a um `challengeToken` opaco que só quem passou no Google recebeu.
   - Staff: sempre.
   - App: `APP_MFA=new-device` (padrão) pede o código em aparelho sem `TrustedDevice` válido; "confiar neste aparelho" vale 30 dias. `always` pede sempre; `off` desliga.
   - "Entrar com e-mail" (só o código, para quem não tem Google) fica ligado no app por `APP_EMAIL_LOGIN`. É um fator só: produto que exige dois fatores para todo mundo desliga.
   - Limite honesto: quando o e-mail da conta é o próprio Gmail, os dois fatores moram na mesma conta Google. O código ainda segura sessão de navegador roubada, consentimento enganado e login num aparelho que não é o seu; contra quem tomou a conta Google inteira, não. Próximo passo, se o produto pedir: passkey (WebAuthn) ou TOTP como segundo fator, no mesmo `LoginResult`.

4. **Sessão**: access JWT curto com `aud` e `kind` + refresh opaco rotativo por família (abaixo), igual nas duas populações, cada uma na sua tabela.

## Peças

| Peça | Formato | Banco guarda | Vida |
|---|---|---|---|
| Código (login ou MFA) | 6 dígitos | `sha256(código + CODE_PEPPER)` | 10 min, 5 tentativas, 5 códigos/h por conta |
| Challenge do MFA | 32 bytes base64url | `sha256(token)` em `challengeHash` | o do código |
| Aparelho confiável (app) | 32 bytes base64url | `sha256(token)` | 30 dias |
| Access token | JWT `sub`, `email`, `kind: 'session'`, `aud` | nada | 15 min app, 10 min staff |
| Refresh token | 32 bytes base64url, opaco | `sha256(token)` + `familyId` | 30 dias app, 12 h staff |
| Link de e-mail | 32 bytes base64url | `sha256(token)` + `kind` | 24 h verificação, 1 h reset |

Por quê o pepper só no código: 6 dígitos são 10⁶ combinações; sem pepper, quem lê o banco quebra o hash na hora. Token de 256 bits não precisa (não há o que adivinhar).

Por quê o teto por hora: as 5 tentativas valem por código, e pedir código novo zera a conta. Só com o cooldown de 60 s ainda sobram 5 palpites por minuto, para sempre.

## Google na web (as duas populações)

```
Next  GET /auth/google?next=/x ──► startGoogleLogin (@repo/session/oauth):
                                     state 24 B, verifier 32 B, nonce 24 B no cookie <prefixo>_oauth
                                     (HttpOnly, SameSite=Lax, path=/auth/google, 10 min)
                                ──► 302 Google: code_challenge S256, nonce = sha256(nonce), openid email profile,
                                     access_type=online, prompt=select_account
Next  GET /auth/google/callback ─► readGoogleCallback: apaga o cookie, state == query (timingSafeEqual)
                                ──► mutation signInWithGoogle(code, verifier, redirectUri, nonce, deviceToken)
API                               troca o code, verifica o id_token, vincula, decide o MFA
                                ──► { session } → cookies de sessão, 302 next
                                ──► { mfa }     → cookie <prefixo>_mfa (challenge, 10 min), 302 /entrar/codigo
Next  /entrar/codigo (server action) ─► verifyMfaCode(challenge, código, trustDevice) → cookies, 302 next
```

- O app de staff chama `staffSignInWithGoogle`/`staffVerifyMfaCode`, que sempre devolvem o desafio: não existe sessão de staff sem o código.
- `redirectUri` tem que estar em `GOOGLE_REDIRECT_URIS` da API (lista dos callbacks de todos os apps web): um code emitido para outro destino não é trocado.
- Erro no callback vira `?error=<CODIGO>` na página de login (`OAUTH_DENIED`, `OAUTH_STATE_INVALID`, `OAUTH_EMAIL_UNVERIFIED`, `OAUTH_ACCOUNT_CONFLICT`, `STAFF_NOT_INVITED`; já estão no catálogo). Log só com a classe do erro: a mensagem da troca pode ecoar o code.
- **Google falso** (`AUTH_GOOGLE_FAKE=1`, recusado em produção): `startGoogleLogin` recebe `authorizeUrl: ${API_URL}/auth/google/fake`, uma página da própria API onde se digita o e-mail. A troca confere o PKCE e o nonce como o Google. O fluxo inteiro (cookie, state, callback, MFA no Mailpit) roda em dev e no e2e sem conta Google.

## Vínculo da conta Google

`AuthService.linkGoogle` (app) e `StaffAuthService.adopt` (staff):

1. Procura pelo `googleSub` (id estável). Achou: é essa conta.
2. Sem `googleSub`: exige `email_verified === true` (senão `OAUTH_EMAIL_UNVERIFIED`) e procura pelo e-mail.
3. Conta com esse e-mail **e outro `googleSub`**: `OAUTH_ACCOUNT_CONFLICT`. Nunca troca o dono em silêncio.
4. App: conta com o e-mail e sem Google ganha o `googleSub`; sem conta, cria. Staff: só adota convite (linha com o e-mail e sem `googleSub`); sem convite, `STAFF_NOT_INVITED`. Tabela de staff vazia e e-mail em `STAFF_BOOTSTRAP_EMAILS`: cria o primeiro admin.

## Staff: regras que o admin precisa ter

- Convidar, mudar papel e desativar são `@StaffCan('staff.manage')`.
- Ninguém muda o próprio papel nem se desativa; o último admin ativo não pode ser rebaixado nem desativado (confira com `count` dentro da mesma transação).
- Desativar um membro revoga as famílias dele (`StaffRefreshToken`) e o `StaffGuard` já recusa na próxima requisição (relê o banco).
- Toda ação de staff sobre dado do app vai para a auditoria com `staffUserId` (`references/config-and-ops.md`).
- Ver usuário do app pelo admin é consulta de staff (`users.view`), nunca "logar como o usuário" com um token do app. Se o produto precisar de impersonação, é um `kind` próprio, curto, auditado e só leitura.

## Login só por código (app, sem Google)

`AuthService.requestLoginCode` / `verifyLoginCode` (desligado com `APP_EMAIL_LOGIN=false`):

1. Normaliza o e-mail (trim, minúsculas). Cria o usuário se não existir (login e cadastro são o mesmo fluxo). Conta suspensa: nada sai, mesma resposta.
2. **Cooldown**: código ativo com menos de 60 s → `CODE_COOLDOWN` com `retryInSeconds`. Mais de 5 códigos na hora → `CODE_COOLDOWN` de 1 h.
3. Invalida os códigos anteriores da mesma finalidade, cria o novo, manda o e-mail.
4. Na verificação: e-mail desconhecido responde `CODE_EXPIRED`, igual a "sem código". Nada revela quem tem conta.
5. `attempts >= 5` → `CODE_LOCKED`. Errou → incrementa e devolve `attemptsLeft`.
6. Acertou → `updateMany({ where: { id, consumedAt: null } })`. `count === 0` = outra requisição consumiu primeiro → `CODE_EXPIRED`.
7. Marca `emailVerifiedAt` (quem leu o código provou o e-mail) e emite a sessão.

O código de MFA segue as mesmas regras, procurado pelo `challengeHash` e com `purpose: MFA`: código de login não serve de MFA e vice-versa.

Some a isso o throttle de login (5/min por IP, `references/rate-limit.md`): tentativas por código seguram força bruta num código; o throttle segura a enumeração.

## Refresh com rotação por família

`AuthService.refreshSession` + `RefreshTokensService`:

```
token apresentado ──► não existe ............................► UNAUTHENTICATED
                 ├──► revokedAt != null (REUSO) ..............► revoga a família + auditoria + UNAUTHENTICATED
                 ├──► vencido ................................► UNAUTHENTICATED
                 └──► revoke(id) com revokedAt: null
                        ├── count 0 (corrida = reuso) ........► revoga a família + UNAUTHENTICATED
                        └── count 1 ..........................► novo par na MESMA família
```

- Cada login abre uma família (`randomUUID()`). Logout revoga a família, não só o token.
- Por quê família e não "todas as sessões do usuário": derruba só a cadeia comprometida (o celular roubado), não o notebook. Para "sair de todos os dispositivos" e troca de senha, use `revokeAllOfUser`.
- Reuso grava auditoria (`REFRESH_TOKEN_REUSED`, metadata `{ familyId, device }`): é o único sinal de roubo que a API vê.
- O cliente precisa de **single-flight**: duas abas renovando com o mesmo token são, para a API, um reuso. Web: `references/web-session.md`. Mobile: skill `react-native-mobile-app`.

### `aud` e `kind` no JWT

Todo sign/verify passa por `RealmTokens` (`auth/realm.ts`): segredo e `aud` da população, mais o `kind` pedido. O `JwtModule` vai registrado **sem** segredo padrão, para um `jwt.verify(token)` solto em outro lugar falhar em vez de aceitar qualquer população. Ticket de tempo real (`kind: 'realtime'`), token de prévia: cada um com seu `kind`, e cada guard recusa os outros. Sem isso, um token de 60 s que mora no JS da página abriria a API inteira.

## Links de uso único (verificação e reset)

`OneTimeTokensService.issue/consume`. Regras do fluxo:

- `requestPasswordReset(email)` **sempre devolve `true`**, exista a conta ou não. O e-mail só sai quando a conta existe e está ativa.
- `resetPassword(token, senha)`: consome o token, grava a senha, marca o e-mail verificado (quem abriu o link lê o e-mail) e **revoga todas as sessões** (`revokeAllOfUser`).
- Token inválido, usado, vencido ou de outro tipo: a mesma resposta (`TOKEN_INVALID`).
- **Verificação por clique, nunca no carregamento da página.** O preview do cliente de e-mail, o antivírus corporativo e o StrictMode do React (efeito roda duas vezes em dev) abrem o link antes da pessoa e consomem o token. A página mostra um botão "Confirmar e-mail" que chama a mutation.

## Login social no mobile (id_token do SDK)

- O app usa o SDK nativo do Google e manda o **id_token** para `signInWithGoogleIdToken` (com o nonce cru, quando o SDK aceita nonce). A API confere com `OAuth2Client.verifyIdToken` e audiência = client id web + client ids nativos (`GOOGLE_NATIVE_CLIENT_IDS`). Nunca confie em `email`/`sub` vindos soltos.
- A resposta é o mesmo `LoginResult` da web: sessão, ou desafio de MFA (tela de código no app). O `trustedDeviceToken` fica no armazenamento seguro do aparelho e vai no próximo login.
- Apple (obrigatório na App Store quando há login social de terceiros) e outros provedores entram pela porta `IdentityVerifier` (`identity-verifier.ts`) com allowlist de provedores e o mesmo vínculo por `subject` com `emailVerified`. Testes: `FakeIdentityVerifier`.

## Variante: sessão em cookie da própria API

Quando só existe web e a API está no mesmo site (`app.<dominio>` e `api.<dominio>`), o callback pode morar na API e ela mesma grava um cookie de sessão HttpOnly, `SameSite=Strict`. O Next não enxerga esse cookie (é de outro host): a rota `/auth/signed-in` do app grava um hint `<app>_signed_in=1` (não HttpOnly, sem segredo) para o middleware redirecionar sem piscar. O hint não é credencial; limpe no logout e em todo `UNAUTHENTICATED`. Cookies separados por população (`<app>_session` e `<app>_staff_session`) e prazo de staff mais curto valem do mesmo jeito. Na dúvida, fique no padrão (refresh opaco + `@repo/session`): serve web e mobile com o mesmo contrato.

## Tempo real (WebSocket do GraphQL)

O JS da página não tem o access token (está em cookie HttpOnly). Para assinar subscriptions:

1. Mutation `realtimeTicket` (HTTP, autenticada, com throttle) devolve um JWT de **60 s** com `kind: 'realtime'`.
2. O cliente abre o socket com `connectionParams: { ticket }`. O `onConnect` verifica o ticket (só `kind: 'realtime'`) e guarda o `userId` no contexto do socket.
3. Os guards HTTP recusam `kind: 'realtime'`; o verificador do ticket recusa os outros.
4. Limites por socket: vida máxima (30 min, o cliente reconecta com ticket novo), sockets por usuário (5; o sexto fecha o mais antigo), subscriptions por socket, e `maxPayload` de 64 KiB (`assets/.../realtime/socket-limits.ts`, veja `pitfalls.md`).

## Checklist

- [ ] `JWT_SECRET` e `STAFF_JWT_SECRET` ≥ 32 chars e diferentes, `CODE_PEPPER` no env validado, nunca no código.
- [ ] `realm.spec.ts`: token do app recusado no staff e vice-versa; ticket recusado como sessão.
- [ ] `permissions.spec.ts`: mutation de staff sem `@StaffCan` ou do app sem `@Can` reprova; matrizes separadas.
- [ ] `code-challenges.spec.ts`: MFA só com o challenge, LOGIN ≠ MFA, corrida, trava, teto por hora.
- [ ] e2e com `AUTH_GOOGLE_FAKE=1`: Google → código no Mailpit → sessão, nas duas populações.
- [ ] Staff sem convite recebe `STAFF_NOT_INVITED`; o último admin não pode ser rebaixado.
- [ ] Toda tabela de token com `@unique` no hash e campo de estado (`consumedAt`/`revokedAt`/`usedAt`).
- [ ] Teste: duas verificações simultâneas do mesmo código, só uma passa.
- [ ] Teste: refresh reapresentado depois da rotação derruba a família (o token novo também para de funcionar).
- [ ] Teste: reset com e-mail inexistente devolve `true` e não manda e-mail.
- [ ] Throttle de login apertado.
