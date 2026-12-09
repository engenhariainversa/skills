# Autenticação

Assets: `assets/apps/backend/src/auth/`, `assets/packages/database/prisma/models/auth.prisma`.

## Peças

| Peça | Formato | Banco guarda | Vida |
|---|---|---|---|
| Código de login | 6 dígitos | `sha256(código + CODE_PEPPER)` | 10 min, 5 tentativas |
| Access token | JWT com `sub`, `email`, `kind: 'session'` | nada | 15 min |
| Refresh token | 32 bytes base64url, opaco | `sha256(token)` + `familyId` | 30 dias, troca a cada uso |
| Link de e-mail | 32 bytes base64url | `sha256(token)` + `kind` | 24 h verificação, 1 h reset |

Por quê o pepper só no código: 6 dígitos são 10⁶ combinações; sem pepper, quem lê o banco quebra o hash na hora. Token de 256 bits não precisa (não há o que adivinhar).

## Login por código de e-mail

`AuthService.requestLoginCode` / `verifyLoginCode`:

1. Normaliza o e-mail (trim, minúsculas). Cria o usuário se não existir (login e cadastro são o mesmo fluxo).
2. **Cooldown**: código ativo com menos de 60 s → `CODE_COOLDOWN` com `retryInSeconds`.
3. Invalida os códigos anteriores (um ativo por vez), cria o novo, manda o e-mail.
4. Na verificação: e-mail desconhecido responde `CODE_EXPIRED`, igual a "sem código". Nada revela quem tem conta.
5. `attempts >= 5` → `CODE_LOCKED`. Errou → incrementa e devolve `attemptsLeft`.
6. Acertou → `updateMany({ where: { id, consumedAt: null } })`. `count === 0` = outra requisição consumiu primeiro → `CODE_EXPIRED`.
7. Marca `emailVerifiedAt` (quem leu o código provou o e-mail) e emite a sessão.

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

### `kind` no JWT

Todo JWT da API divide o `JWT_SECRET`. O `kind` decide a porta: `verifyAccessToken` só aceita `kind: 'session'`. Ticket de tempo real (`kind: 'realtime'`), token de admin, token de prévia: cada um com seu `kind`, e cada guard recusa os outros. Sem isso, um token de 60 s que mora no JS da página abriria a API inteira.

## Links de uso único (verificação e reset)

`OneTimeTokensService.issue/consume`. Regras do fluxo:

- `requestPasswordReset(email)` **sempre devolve `true`**, exista a conta ou não. O e-mail só sai quando a conta existe e está ativa.
- `resetPassword(token, senha)`: consome o token, grava a senha, marca o e-mail verificado (quem abriu o link lê o e-mail) e **revoga todas as sessões** (`revokeAllOfUser`).
- Token inválido, usado, vencido ou de outro tipo: a mesma resposta (`TOKEN_INVALID`).
- **Verificação por clique, nunca no carregamento da página.** O preview do cliente de e-mail, o antivírus corporativo e o StrictMode do React (efeito roda duas vezes em dev) abrem o link antes da pessoa e consomem o token. A página mostra um botão "Confirmar e-mail" que chama a mutation.

## Login social verificado no servidor

`identity-verifier.ts`: porta `IdentityVerifier` injetada por `IDENTITY_VERIFIER`.

- O app manda o **ID token** do provedor. A API confere assinatura, emissor, audiência e validade com o SDK oficial (Firebase Admin `verifyIdToken`, `google-auth-library` `verifyIdToken`, Apple pelas chaves JWKS). Nunca confie em `email`/`uid` vindos soltos.
- Allowlist de provedores (`ALLOWED_PROVIDERS`). Um provedor novo habilitado no console não entra sozinho.
- Vínculo por `subject` (id estável), não por e-mail. Conta existente com o mesmo e-mail só é vinculada se `emailVerified === true`.
- Conta de serviço em uma linha do `.env`: JSON cru ou base64 (`parseServiceAccount`). Config inválida → `SERVICE_UNAVAILABLE` (503), token ruim → `UNAUTHENTICATED` (401).
- Testes: `.overrideProvider(IDENTITY_VERIFIER).useValue(new FakeIdentityVerifier())` e `FakeIdentityVerifier.token({ subject: 'u1', email: 'a@example.com' })`.

## Variante: OAuth web com PKCE e sessão em cookie da API

Quando o painel web loga só com Google (ou outro OIDC) e a API está no mesmo site (`app.<dominio>` e `api.<dominio>`):

```
GET /auth/google?next=/x ──► gera state (24 bytes) + PKCE verifier/challenge
                             cookie `<app>_oauth` = JWT curto {state, verifier, next}
                               HttpOnly, SameSite=Lax, path=/auth/google, 10 min
                         ──► 302 para o provedor com state + code_challenge (S256)
GET /auth/google/callback ─► apaga o cookie oauth; state do cookie == state da query (timingSafeEqual)
                         ──► troca code + verifier, verifica o id_token (audiência = clientId)
                         ──► cookie de sessão HttpOnly, SameSite=Strict, servido pela API
                         ──► 302 para <app>/auth/signed-in?next=...
```

- `access_type: 'online'`: só login, sem refresh token do provedor guardado.
- Erro no callback vira `?error=<CODIGO>` na página de login (`OAUTH_DENIED`, `OAUTH_STATE_INVALID`, `OAUTH_FAILED`; acrescente ao catálogo de erros). Log só com a classe do erro (a mensagem da troca pode ecoar o code).
- **Hint no front**: o Next não enxerga o cookie da API (é de outro host). A rota `/auth/signed-in` do app grava um cookie `<app>_signed_in=1` (não HttpOnly, sem valor secreto); o middleware redireciona por ele sem piscar a tela. O hint **não é credencial**: toda página ainda pergunta `me` à API, e hint velho custa uma ida ao login. Limpe o hint no logout e em todo `UNAUTHENTICATED`.
- **Provedor falso para dev e testes** (`AUTH_<PROVEDOR>_FAKE=1`, recusado em produção no env): a URL de autorização aponta para uma página de consentimento da própria API, e a troca confere o PKCE como o provedor faria. O fluxo real (cookie de state, verifier, callback) roda inteiro no e2e.
- Admin da plataforma: cookie e `kind` próprios. Sessão do painel nunca abre a API de admin e vice-versa.

Quando escolher: refresh opaco (fluxo principal) serve web + mobile com o mesmo contrato. Cookie da API com PKCE serve quando só existe web e o login é só social. Na dúvida, refresh opaco.

## Tempo real (WebSocket do GraphQL)

O JS da página não tem o access token (está em cookie HttpOnly). Para assinar subscriptions:

1. Mutation `realtimeTicket` (HTTP, autenticada, com throttle) devolve um JWT de **60 s** com `kind: 'realtime'`.
2. O cliente abre o socket com `connectionParams: { ticket }`. O `onConnect` verifica o ticket (só `kind: 'realtime'`) e guarda o `userId` no contexto do socket.
3. Os guards HTTP recusam `kind: 'realtime'`; o verificador do ticket recusa os outros.
4. Limites por socket: vida máxima (30 min, o cliente reconecta com ticket novo), sockets por usuário (5; o sexto fecha o mais antigo), subscriptions por socket, e `maxPayload` de 64 KiB (`assets/.../realtime/socket-limits.ts`, veja `pitfalls.md`).

## Checklist

- [ ] `JWT_SECRET` ≥ 32 chars e `CODE_PEPPER` no env validado, nunca no código.
- [ ] Toda tabela de token com `@unique` no hash e campo de estado (`consumedAt`/`revokedAt`/`usedAt`).
- [ ] Teste: duas verificações simultâneas do mesmo código, só uma passa.
- [ ] Teste: refresh reapresentado depois da rotação derruba a família (o token novo também para de funcionar).
- [ ] Teste: reset com e-mail inexistente devolve `true` e não manda e-mail.
- [ ] Throttle de login apertado.
