# Idempotency-Key em POST público

O cliente da sua API manda `POST /v1/charges`, a rede cai antes da resposta e ele repete. Sem chave, surgem duas cobranças. Com `Idempotency-Key: <uuid do cliente>`, a segunda chamada devolve a primeira.

## Contrato

| Situação | Resposta |
|---|---|
| chave nova | executa, 201, guarda o id do recurso |
| mesma chave, mesmo corpo, já concluída | devolve o recurso guardado com o status original e o header `Idempotent-Replayed: true` |
| mesma chave, corpo diferente | 422 `IDEMPOTENCY_KEY_REUSED` |
| mesma chave, primeira ainda rodando | 409 `IDEMPOTENCY_IN_PROGRESS` (o cliente espera e repete) |
| primeira falhou | a chave é liberada, porque nada foi criado, e o cliente repete com a mesma |
| mais de 24 h | a chave foi esquecida e vale como nova |

- Formato da chave: 1 a 255 caracteres ASCII visíveis (`IDEMPOTENCY_KEY_PATTERN`). Valide no controller e responda 400 se não bater.
- Escopo: a chave de API ou a conta (`@@unique([scope, key])`). Dois clientes podem usar a mesma chave.
- Chave obrigatória ou opcional: comece opcional e documente. Torne obrigatória em rotas de dinheiro.

## Como funciona

1. `hash = sha256(JSON canônico do corpo)`. Canônico quer dizer chaves ordenadas em todo nível e `undefined` fora: `{a,b}` e `{b,a}` são o mesmo pedido.
2. `INSERT` da linha `IN_PROGRESS` com `lockedUntil = now + 2 min`. A unique garante que só uma requisição ganha.
3. Quem perdeu (P2002) lê a linha:
   - hash diferente → `KEY_REUSED`;
   - `COMPLETED` → replay;
   - lock ainda válido → `IN_PROGRESS`;
   - lock vencido → o processo que pegou morreu. A requisição assume com `updateMany where lockedUntil = <o lido>`, e só uma vence.
4. Execução:
   - ok → `COMPLETED` com `resourceId`;
   - erro → `DELETE` da linha, e o erro sobe.
5. Purge de hora em hora, desligável com `IDEMPOTENCY_PURGE_DISABLED=1`.

O replay devolve o **recurso atual** (busca pelo `resourceId`), não a resposta congelada. Assim, uma cobrança paga entre as duas chamadas aparece como paga. Se o contrato exige a resposta idêntica, guarde o corpo da resposta na linha.

## No controller

```ts
@Post('charges')
async create(@Headers('idempotency-key') key: string | undefined, @Body() body: CreateChargeDto, @Res({ passthrough: true }) res: Response) {
  const run = () => this.charges.create(apiKey.accountId, body);
  if (!key) return this.toView(await run());
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) throw new BadRequestException('IDEMPOTENCY_KEY_INVALID');
  const r = await this.idempotency.run(apiKey.id, key, body, run);
  if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(r.responseStatus);
  return this.toView(await this.charges.get(r.resourceId));
}
```

Converta `IdempotencyError` no filtro global de erros (`httpStatus` + `code`), no mesmo formato dos outros erros da API.

## Do outro lado: você chamando um provedor

Quando **você** manda `Idempotency-Key` para um provedor, gere uma **chave nova por tentativa lógica**, inclusive no "tentar de novo" manual. O provedor guarda a resposta, erros inclusive, por 24 h. Se a chave for reaproveitada depois de um erro, o mesmo erro volta para sempre. Uma chave derivada de algo estável (`<cobrança>:<tentativa>`) serve, desde que o número da tentativa mude.
