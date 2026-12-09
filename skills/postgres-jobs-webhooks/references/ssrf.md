# Anti-SSRF: buscar URL que veio de fora

Vale para webhook de saída, "importar desta URL", preview de link, checagem de link quebrado e qualquer `fetch` cujo destino o usuário (ou um LLM) escolhe. Sem proteção, o servidor vira proxy para a rede interna: metadata da nuvem em `169.254.169.254`, o Postgres na rede do docker, o painel do roteador.

## Duas camadas

**1. `validateUrl`: forma da URL.** Roda na criação e na edição (erro amigável no formulário) **e de novo a cada envio**.

- Só `https:`. `http:` só com `allowPrivate`.
- Sem `usuario:senha@`.
- Porta padrão ou entre 1024 e 65535. Isso fecha 22, 25, 6379 e outras portas de serviço.
- Sem IP literal. O Node não chama `lookup` para IP literal, então a camada 2 não veria esse caso. O parser WHATWG já normaliza `0x7f.1`, `2130706433` e `0177.0.0.1` para `127.0.0.1`.
- Sem `localhost` e sem os sufixos `.local`, `.internal`, `.localhost` e `.home.arpa`.
- No máximo 2048 caracteres.

**2. `safeLookup`: endereço resolvido, na hora de conectar.** O `lookup` é passado para o `http(s).request`, que resolve **todos** os endereços. Se **qualquer um** for privado, o lookup falha com `SsrfBlockedError`. Senão, entrega ao socket exatamente os endereços conferidos.

Por quê no `lookup` e não "resolver, conferir e depois fazer fetch": entre a conferência e o fetch, o DNS pode responder outra coisa (DNS rebinding, TTL 0). Com o lookup fixado, o socket conecta no endereço conferido, e o TLS continua usando o hostname para SNI e certificado.

## Faixas bloqueadas

`BlockList` do `node:net`, sem dependência:

| IPv4 | O que é |
|---|---|
| 0.0.0.0/8, 127.0.0.0/8 | "este host", loopback |
| 10/8, 172.16/12, 192.168/16 | privadas |
| 100.64.0.0/10 | CGNAT (também usada por VPNs mesh) |
| 169.254.0.0/16 | link-local, metadata da nuvem |
| 192.0.0.0/24, 192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24 | IETF, documentação |
| 192.88.99.0/24, 198.18.0.0/15 | relay 6to4, benchmark |
| 224.0.0.0/4, 240.0.0.0/4 | multicast, reservado, broadcast |

| IPv6 | O que é |
|---|---|
| ::, ::1 | não especificado, loopback |
| fc00::/7, fe80::/10, fec0::/10 | unique local, link-local, site-local |
| ff00::/8 | multicast |
| 100::/64, 2001:db8::/32, 2001::/32, 64:ff9b:1::/48 | discard, documentação, Teredo, NAT64 local |

**IPv4 dentro de IPv6.** As formas `::ffff:10.0.0.1` (mapeado), `::ffff:a00:1` (mapeado em hex), `::10.0.0.1` (compatível), `64:ff9b::10.0.0.1` (NAT64) e `2002:0a00:0001::` (6to4) são convertidas para IPv4 e conferidas de novo. Sem isso, `::ffff:127.0.0.1` passa.

O que não é IP conta como privado. A regra falha fechada.

## No envio

- `agent: false`: sem pool, nenhuma conexão reaproveitada para um IP de antes.
- Redirect não é seguido. Um 302 para `http://169.254.169.254/` é o desvio mais comum. Se o produto precisa seguir redirect, siga à mão, no máximo 3 vezes, e passe cada `Location` pelas duas camadas.
- Prazo total (`setTimeout` + `req.destroy`), não só `timeout` de socket ocioso. Um servidor que pinga um byte por segundo segura o socket para sempre.
- A resposta é limitada (1 KiB para webhook, alguns MB para "importar"), e passando disso o socket é destruído.
- `ssrf_blocked` e `url_invalid` são falhas definitivas. Repetir não muda o DNS de ninguém.

## Dev e testes

`allowPrivate` aceita `http:` e endereços privados, para o receptor em `localhost` ou na rede do docker. Ele vem de `WEBHOOKS_ALLOW_PRIVATE_URLS=1` **e** de `NODE_ENV !== 'production'`. A segunda condição impede que uma variável esquecida abra a produção.

Para testar a camada 2 sem rede, passe um `resolve` falso:

```ts
const sender = new SafeWebhookSender({ allowPrivate: false, resolve: async () => [{ address: '10.0.0.5', family: 4 }] });
expect((await sender.send({ url: 'https://rebind.example.com/x', body: '{}', headers: {} })).error).toBe('ssrf_blocked');
```

## Fora do Node HTTP

`fetch` global (undici) não aceita `lookup` por requisição. Para usá-lo, crie um `Agent` do undici com `connect: { lookup: safeLookup(...) }` e passe como `dispatcher`. Senão, use `http(s).request` como o `sender.ts`.
