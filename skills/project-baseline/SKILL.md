---
name: project-baseline
description: Confere um projeto (novo ou existente) contra o padrão das outras skills deste kit - shell das SPAs com sidebar recolhível e conteúdo 100%, subdomínio m. com redirecionamento por dispositivo, design system com tokens e tema escuro padrão, monorepo e Docker, deploy com rollback, CI em runner self-hosted, app mobile com build local e OTA, publicação nas lojas, página de assets, segurança do backend (login Google + MFA por e-mail, equipe separada dos usuários do produto), filas e webhooks, SEO e i18n, IA e MCP, app desktop e processo do agente - e entrega um relatório do que falta, com prioridade e a skill que resolve cada item. Use sempre que o usuário pedir "audita o projeto", "o que falta nesse projeto", "confere com o padrão", "checklist de pré-requisitos", "projeto novo, o que preciso ter", "esse repo segue nossas skills?", ou antes de começar um projeto novo para saber o que montar primeiro.
---

# Linha de base de um projeto

As outras skills deste kit ensinam *como* montar cada peça. Esta confere *se* as peças estão lá. O checklist em `references/checklist.md` é a lista única de premissas: cada linha diz o que é, como detectar no repositório, a prioridade e a skill que cobre. Quando uma skill muda o padrão, a linha correspondente muda junto.

## Quando usar

- **Projeto novo**: antes do primeiro commit, percorra o checklist como roteiro. As linhas P0 são o mínimo para ir a produção; monte-as na ordem das seções.
- **Projeto existente**: rode a auditoria abaixo e entregue o relatório. Não corrija nada sem a pessoa escolher o que entra.

## Auditoria

1. **Escopo.** Descubra o que o projeto tem: apps web (`apps/*` com `next.config.*`), app mobile (`app.json`/`app.config.*` com `expo`), backend, deploy (`.github/workflows`, `docker-compose*.yml`). Seções que não se aplicam (sem app mobile, sem site público, sem jobs, sem IA, sem app desktop) saem como **N/A**, não como falta.
2. **Ref certa.** Audite a branch principal atualizada (`git fetch` e `origin/main`), não o checkout local, que pode estar atrás. Leia com `git show origin/main:<arquivo>` se a árvore de trabalho estiver em outra branch. Só leitura: nada de install, build ou docker do projeto.
3. **Detecção.** Para cada linha aplicável, rode o "como detectar". É heurística: quando o grep não decide (o arquivo existe mas não dá para saber se cumpre), abra o arquivo e julgue. Registre a evidência (caminho e linha) tanto do que passa quanto do que falta.
4. **Branches abertas.** Se a peça existe só numa branch não mesclada, marque **parcial** e cite a branch; não conta como pronta.
5. **Relatório.** Use o formato abaixo. Ordene por prioridade e, dentro dela, pela ordem das seções do checklist (que é a ordem em que as peças dependem umas das outras).

## Prioridades

| Nível | Significa |
|---|---|
| **P0** | Risco de quebrar produção, perder dado ou ser recusado na loja. Resolver antes da próxima entrega. |
| **P1** | O padrão do kit; a falta custa retrabalho ou incidentes. Planejar no ciclo atual. |
| **P2** | Melhoria; vale quando mexer na área. |

## Formato do relatório

```markdown
# Linha de base: <projeto> (<ref auditada>, <data>)

Resumo: X de Y premissas aplicáveis atendidas · P0 em falta: N · N/A: <seções>

## P0
- [ ] <premissa> — <evidência: o que existe / o que falta, com caminho> → skill `<skill>`: <passo concreto>

## P1
...

## Atendidas
- <seção>: <premissas atendidas, uma linha>
```

Cada item em falta termina com a skill que resolve e o passo concreto ("copiar `assets/...`", "seguir a seção X"). Se o projeto tem uma solução própria que cumpre a intenção por outro caminho, marque como atendida e anote a diferença: o checklist descreve o resultado, não exige o arquivo idêntico ao template.

## Depois do relatório

Pergunte quais itens viram cards ou PRs. Ao corrigir, use a skill indicada em cada linha. Divergência que valha para todos os projetos (o projeto faz melhor que o padrão) é sinal para atualizar a skill e esta lista, não para forçar o projeto a regredir.
