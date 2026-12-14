# Chaves de API e permissões

Assets: `assets/apps/backend/src/api-keys/`, `assets/apps/backend/src/permissions/`.

## Chaves de API

Formato: `<prefixo>_sk_<43 chars>` (secreta) e `<prefixo>_pk_<43 chars>` (publicável). 43 chars = 32 bytes em base64url.

| Regra | Por quê |
|---|---|
| Prefixo tipado e curto do produto | secret scanning (GitHub e afins) reconhece a chave vazada; o throttler separa chave de JWT sem banco; o suporte vê o tipo no log |
| Banco guarda só `sha256(chave)` (`@unique`), `prefix`, `last4` | vazou o banco, não vazou a chave. sha256 puro basta: 256 bits aleatórios não se adivinham, e o digest vai direto no índice |
| Chave inteira aparece **uma vez**, na resposta da criação | não existe "ver chave" depois; perdeu, cria outra e revoga a velha |
| Tela mostra `prefix…last4` | a pessoa reconhece qual é qual sem expor |
| Parse do Bearer com regex estrita antes do banco | lixo não vira consulta |
| `revokedAt`, `expiresAt`, `lastUsedAt` | revogar não apaga (auditoria); `lastUsedAt` atualizado fora do caminho crítico, no máximo 1x/min |
| Limite de chaves por dono | evita que uma conta crie buckets de rate limit à vontade |

### Escopos

`@RequireScopes('items:read')` no handler ou na classe; o `ApiKeyGuard` confere que a chave tem **pelo menos um**. Sem escopo exigido = qualquer chave válida. Erro: `INSUFFICIENT_SCOPE` com `required` em `extensions`.

Escopos como strings `recurso:ação` numa lista `as const` do pacote compartilhado; a tela de criação mostra a mesma lista.

### Chave publicável (navegador)

Vai no HTML de um site do cliente, então é pública por definição. O que segura:

- Só escopos de leitura.
- Amarrada a domínios cadastrados (`allowedDomains`): `Origin`, ou a origem do `Referer` se não houver Origin, tem que casar com um host exato ou um `*.dominio` (subdomínio, não o apex). Só `https` na porta padrão; `localhost` só fora de produção.
- Rate limit por chave **e IP**, menor que o da secreta.
- Origin é forjável fora do navegador: isto barra a página de outro site usando a chave, não um servidor. Por isso só leitura.

Chave **secreta** chegando com `Origin` e `Sec-Fetch-Mode: cors` foi colada num front: recuse e avise o dono (ela já vazou; peça rotação).

## Permissões

### Matriz única

`permissions.ts`: `PERMISSIONS = { 'recurso.acao': [papéis] }` com `satisfies Record<string, readonly Role[]>`. `can(role, perm)` e `permissionsOf(role)`.

- Mudar um direito é mudar **uma linha** aqui. Nenhum `if (role === 'owner')` espalhado.
- Grupos nomeados (`ALL`, `MANAGERS`, `OWNER`) deixam a tabela legível.
- A API expõe `me.permissions = permissionsOf(papel)` só para o front esconder botão. Esconder não é controle.

### `@Can()` em toda mutation

```ts
@Resolver(() => Item)
@UseGuards(GqlAuthGuard)
export class ItemsResolver {
  @Mutation(() => Boolean)
  @Can('items.delete')
  deleteItem(@Args('id', { type: () => ID }) id: string, @CurrentUser() user: SessionUser) { ... }
}
```

`PermissionGuard` lê `req.user.role` (o papel no tenant ativo, posto no JWT ou carregado pelo guard de auth).

### Testes

1. **Matriz escrita à mão** (`permissions.spec.ts`): `EXPECTED` repete a tabela. Mudou `permissions.ts` sem mudar o teste, reprova. Força a mudança de direito a ser consciente e revisada.
2. **Teste estático**: lê todo `*.resolver.ts`, acha cada `@Mutation(` e exige `@Can(` entre ele e o nome do método. Exceções num `OPEN` com o motivo (login, logout, escolher tenant). Mutation nova não nasce aberta.
3. **Papel × resolver** (e2e): uma lista `[nome, operação, variáveis, papéisPermitidos]`; para cada uma, roda com cada papel e confere `FORBIDDEN` exatamente para quem não está na lista. Use ids inexistentes: quem passa no guard falha depois com `NOT_FOUND`, o que prova que passou.
   - **Rode do papel mais fraco para o mais forte.** Se o owner vem primeiro, a chamada dele muda o estado (desliga algo, sobe um limite) e os outros caem em "nada a mudar" em vez de `FORBIDDEN`. Ou resete o estado entre papéis.
   - Junte as falhas numa lista e compare com `[]`: um erro mostra todos.

### Staff: matriz própria

A equipe do CMS/admin tem `STAFF_PERMISSIONS` (`src/staff-auth/staff-permissions.ts`) e `@StaffCan('recurso.acao')`, que autentica como staff e confere o papel no mesmo guard. Papel do app nunca vale no staff e vice-versa (o teste confere). Resolver de staff mora em `src/staff-*` e tem tudo com prefixo `staff` no schema; o teste estático exige `@StaffCan` ali e `@Can` no resto. Regras do admin (último admin, não mudar o próprio papel): `references/auth.md`.

## Isolamento multi-tenant

- Toda consulta de recurso de tenant filtra por `tenantId` do contexto (do JWT ou da sessão), nunca do argumento.
- Recurso de outro tenant responde **`NOT_FOUND`**, igual a "não existe". `FORBIDDEN` confirmaria que o id existe.
- Escrita usa `updateMany`/`deleteMany` com `{ id, tenantId }` e `count === 0 → NOT_FOUND`, ou busca com o filtro antes.
- Teste de isolamento (e2e): dois tenants; o segundo lista (vazio), lê por id (`NOT_FOUND`), tenta editar e apagar (`NOT_FOUND`), e no fim o dado do primeiro está intacto.
- Mutation que recebe `userId` de destino (notificar, convidar) não existe na API pública: o backend decide o destinatário.
