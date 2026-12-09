# Lições

Erros que não eram óbvios, já resolvidos, para o próximo agente (ou pessoa) achar antes de depurar.

- **Antes de depurar um erro**, procure aqui: `grep -ril "<trecho da mensagem>" docs/lessons`.
- **Ao resolver um erro que não era óbvio**, registre uma lição no mesmo PR da correção.

Um arquivo por lição, `AAAA-MM-DD-<slug>.md` (slug curto, minúsculas e hífens). Arquivo próprio, nunca uma lista
única: PRs em paralelo não disputam o mesmo arquivo.

## Formato

```markdown
# <título curto: o que acontece>

- **Sintoma:** a assinatura literal do erro (mensagem, código, comando, tela), para dar match na busca.
- **Causa:** o que estava errado de fato, verificado.
- **Correção:** o que resolveu, com arquivo ou comando.
- **Como evitar:** a regra ou checagem que pega da próxima vez (teste, script de CI, linha no CLAUDE.md).
- **Evidência:** observado | corrigido | confirmado · card · PR/run.
```

"Confirmado" só quando a correção foi verificada rodando (teste, build, CI verde). Lição que vira regra geral
também ganha uma linha no `CLAUDE.md`.

Nunca inclua segredos, tokens, dados de clientes nem caminhos e nomes de máquinas.
