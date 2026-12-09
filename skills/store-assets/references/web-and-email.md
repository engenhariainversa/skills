# Marca na web e no e-mail

O mesmo SVG da marca vira os ícones do site e a logo dos e-mails. Nada de PNG desenhado à mão que diverge do símbolo.

## Web (Next.js App Router)

Arquivos-convenção do Next em `apps/<web>/app/`. Modelos em `assets/web/`.

| Arquivo | O que é | Como |
|---|---|---|
| `app/icon.svg` | favicon moderno (abas, atalhos) | cópia do `symbol.svg` da marca; o Next gera o `<link rel="icon">` |
| `app/favicon.ico` | fallback para navegadores velhos | opcional; 32×32 a partir do mesmo SVG |
| `app/apple-icon.tsx` | ícone da tela de início do iOS, 180×180 | `ImageResponse` de `next/og`, fundo cheio (o iOS aplica a máscara) |
| `app/opengraph-image.tsx` | prévia em links compartilhados, 1200×630 | `ImageResponse` com logo + frase; um por rota quando a rota merece |

Por que `next/og` e não PNG versionado: o ícone sai do mesmo desenho e da mesma cor do brand a cada build; trocar a cor é editar um token. Satori (dentro do `next/og`) aceita `<img>` com data URI SVG e fontes TTF/OTF lidas do disco (não `woff2`, não Google Fonts no build).

O app web em `m.` (build web do app Expo) usa o `favicon.png` gerado pelo `generate.mjs` (`web.favicon` no `app.json`).

## Logo no e-mail: PNG inline (cid)

Clientes de e-mail (Gmail, Outlook) **não mostram SVG** e bloqueiam `data:` URI em `<img>`. Imagem remota fica bloqueada até o usuário clicar em "mostrar imagens". A logo que sempre aparece é um **PNG anexado inline** e referenciado por `cid:`.

1. Gere um PNG da logo em 2x da largura exibida (ex.: 320 px para exibir a 160), fundo transparente ou da cor do cabeçalho, a partir do SVG (pelo `sharp`, no mesmo script de ícones ou num script do pacote de e-mail). Versione o PNG gerado.
2. Anexe com `Content-ID` e use no HTML:

```ts
// nodemailer
await transporter.sendMail({
  to,
  subject,
  html: `<img src="cid:logo@<app>" width="160" height="40" alt="<Nome do produto>" style="display:block;border:0">`,
  attachments: [{ filename: 'logo.png', path: LOGO_PNG_PATH, cid: 'logo@<app>', contentDisposition: 'inline' }],
});
```

- `width`/`height` no atributo (o Outlook ignora CSS de tamanho).
- `alt` com o nome do produto: aparece quando a imagem não carrega.
- Teste num Mailpit/MailHog local e num cliente real antes de mudar a logo.
- Nunca: `<img src="data:image/svg+xml...">`, `<svg>` inline, logo em URL do app atrás de login.
