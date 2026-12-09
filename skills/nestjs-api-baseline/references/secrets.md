# Segredos em repouso

Assets: `assets/apps/backend/src/common/crypto.ts` (+ `crypto.spec.ts`), `assets/apps/backend/src/scripts/rotate-secrets.ts`.

## Hash ou cifra?

| O segredo | Guarde | Exemplo |
|---|---|---|
| A API gera e só precisa conferir depois | **hash** (sha256; pepper se for curto) | código de login, refresh, link de e-mail, chave de API |
| A API precisa usar de volta, em claro | **cifra** (AES-256-GCM) | token OAuth de integração, credencial de banco/gateway do cliente, segredo de assinatura de webhook |
| Senha de pessoa | **hash lento** (bcrypt/argon2) | senha |

## Envelope

```
v{n}.base64(iv 12 bytes).base64(tag 16 bytes).base64(ciphertext)
```

- Autocontido numa coluna `text`. A versão da chave vai junto; uma coluna `secretKeyVersion` ao lado ajuda a consultar quem falta rotacionar.
- **AAD = id da linha dona.** O blob de uma linha não abre em outra: quem copia o blob de uma conta para outra no banco não faz a API usar a credencial alheia.
- IV aleatório a cada cifra (nunca reaproveite IV com a mesma chave no GCM).
- Erro de decifra é sempre a mesma frase. Nunca diz se foi chave errada, adulteração ou AAD, nunca carrega material de chave.

Por quê anel com AAD (e não chave mestra + lista de anteriores): o AAD amarra o blob à linha, e o script de rotação recifra de forma idempotente com guarda de corrida.

## Anel de chaves

```bash
# .env (produção: secret do deploy)
SECRETS_ENCRYPTION_KEYS="1=<base64 32 bytes>"
openssl rand -base64 32
```

- A **maior** versão cifra; **todas** decifram.
- `env.ts` valida com o mesmo `parseKeyRing` do runtime: chave de tamanho errado derruba o boot com mensagem clara, não o primeiro decrypt em produção.
- O compose de produção usa `${SECRETS_ENCRYPTION_KEYS:?}`: sem a chave, nem sobe.
- Serviço recebe o anel por DI (`{ provide: KEY_RING, useFactory: () => parseKeyRing(env.SECRETS_ENCRYPTION_KEYS) }`); `crypto.ts` é puro e testável.

## Rotação

1. Gere a chave nova e acrescente: `SECRETS_ENCRYPTION_KEYS="1=<antiga>,2=<nova>"`.
2. Deploy. Escritas novas já saem em `v2`; leituras de `v1` seguem funcionando.
3. `pnpm --filter backend secrets:rotate`. Idempotente: linha já em `v2` é pulada. Grava com `updateMany({ where: { id, secretEncrypted: <o que leu> } })`: se alguém reconectou no meio, pula.
4. Repita até `falha(s) 0` e `recifrada(s) + sem mudança = total`.
5. Remova `1=` e faça deploy.

O script imprime só ids, versões e contagens. Linha que não abre com nenhuma chave fica como está e é listada: o dono reconecta a integração.

Rotacione quando alguém com acesso à chave sai, quando a chave aparece onde não devia, e por calendário (anual).

## Mostrar sem revelar

`maskSecret(valor)` → `sk_l…9f2a`. A tela de integração mostra isso e um botão "substituir"; nunca devolve o segredo em claro pela API depois de gravado.

## Checklist

- [ ] Nenhum segredo de terceiro em coluna de texto puro.
- [ ] AAD em toda cifra nova.
- [ ] `crypto.spec.ts`: ida e volta, AAD errado falha, rotação idempotente.
- [ ] Chave de produção só no secret do deploy; dev usa uma chave de dev no `.env.example` (nunca a de produção).
