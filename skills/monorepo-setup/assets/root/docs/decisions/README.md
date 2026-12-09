# Decisões

Decisões de produto e de arquitetura tomadas durante o trabalho, para ninguém refazer a discussão nem
desfazer a escolha sem saber por quê. O agente decide pelo caminho mais simples alinhado ao padrão do repo,
registra aqui e segue; só para quando a decisão é de produto e nova (ver `CLAUDE.md`).

Um arquivo por card: `docs/decisions/<CARD>-<slug>.md` (sem card: `AAAA-MM-DD-<slug>.md`). Sem numeração
global: duas histórias em paralelo escrevem em arquivos diferentes e o merge não conflita nem renumera.

## Formato

```markdown
# Decisões — <CARD>

## AAAA-MM-DD — <título da história>

- **<a decisão em uma frase>.** Opções consideradas, a escolha e o motivo; precedente, se houver.
- **<outra decisão>.** ...
```

- Itens com marcador, sem número. Para citar outra decisão: arquivo + título em negrito
  (`<CARD>, **<título>**`).
- O card voltou a ter trabalho: nova seção datada no mesmo arquivo.
- Decisão que revisa outra diz qual substitui; o arquivo antigo não é editado.
- Resuma as mesmas decisões na descrição do PR ("Decisões tomadas").
