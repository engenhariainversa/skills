# E-mail transacional

Assets: `assets/apps/backend/src/mail/{mailer,mail.module,templates}.ts`.

## Porta com SMTP opcional

```ts
export interface Mailer { send(message: MailMessage): Promise<boolean> }
```

- `SmtpMailer`: nodemailer com `SMTP_URL` (`smtp://user:pass@host:587` usa STARTTLS; `smtps://...:465` TLS direto). Uma variável em vez de quatro: menos erro de configuração.
- `LogMailer` quando não há `SMTP_URL`: em dev escreve assunto e texto (com o link) no log; em produção só avisa, porque o link carrega token.
- `send()` **nunca lança**. Devolve `false` e loga a classe do erro (erro de SMTP pode ecoar a mensagem, e a mensagem carrega token). Cadastro, convite e reset não quebram por e-mail fora do ar.
- `MailModule` registra por `useFactory`. Testes: `overrideProvider(MAILER).useValue({ send: jest.fn().mockResolvedValue(true) })` e leia o link da chamada.

Por quê porta + log e não serviço que lança: a CI, o primeiro deploy e o ambiente sem SMTP seguem funcionando, e o fluxo que depende de e-mail (convite) ainda pode mostrar o link uma vez na tela para quem convidou.

Quando o envio importa (código de login), o chamador olha o `false` e responde `SERVICE_UNAVAILABLE` em vez de dizer "enviado".

## Templates puros

```ts
export function passwordResetEmail({ name, link }: { name: string; link: string }): MailContent // { subject, text, html }
```

- Função pura: dados entram, `{ subject, text, html }` sai. Testável sem SMTP (snapshot ou `toContain`).
- HTML inline simples, sem framework de template: cliente de e-mail renderiza mal CSS externo e `<style>`.
- **Todo valor de usuário passa por `escapeHtml`** no HTML (nome com `<script>` no cadastro vira texto). No texto puro, não.
- Sempre texto puro junto (filtros de spam e leitores de tela).
- Botão + "se o botão não funcionar, copie este endereço" com o link visível.
- Rodapé diz quanto tempo o link vale e "se não foi você, ignore".
- Código de MFA (`mfaCodeEmail`) tem texto diferente do código de login: diz que alguém acabou de entrar com a conta Google e que, se não foi a pessoa, ela não deve passar o código a ninguém.
- Logo da marca: `cid:` anexado (skill `store-assets`), nunca imagem remota (bloqueada por padrão nos clientes).

## Mailpit no compose de dev

```yaml
  mailpit:
    image: axllent/mailpit:v1.21
    ports:
      - "<porta-ui>:8025"
    environment:
      MP_SMTP_AUTH_ACCEPT_ANY: 1
      MP_SMTP_AUTH_ALLOW_INSECURE: 1

  backend:
    environment:
      - SMTP_URL=smtp://mailpit:1025
      - MAIL_FROM=<app> <no-reply@example.com>
    depends_on:
      mailpit:
        condition: service_started
```

Tudo que o backend manda cai na UI do Mailpit; nada sai para a internet. A porta 1025 fica só na rede do compose.

## Produção

- `SMTP_URL` do provedor (Mailgun, SES, Postmark, Resend por SMTP) como secret do deploy.
- `MAIL_FROM` num domínio com SPF, DKIM e DMARC configurados, senão vai para spam.
- `EMAIL_REPLY_TO` se o remetente for `no-reply`.
- Links de e-mail usam `APP_URL` do env, nunca o host da requisição (Host header é do cliente).
