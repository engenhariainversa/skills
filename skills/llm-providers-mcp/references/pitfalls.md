# Armadilhas

Formato: Sintoma → Causa → Regra.

## 1. Cache de prompt escrito e nunca lido

- **Sintoma:** duas chamadas seguidas com o mesmo `system` e o mesmo prefixo `stable` (ex.: criticar e depois revisar o mesmo texto). Ambas gravam cache (`cacheWriteTokens` alto) e a segunda não lê nada (`cacheReadTokens` = 0). O relatório de custo mostra taxa de acerto 0% na etapa.
- **Causa:** na API da Anthropic, mudar `output_config.format` (o schema JSON da saída) invalida o cache. O schema faz parte do que é cacheado; prefixo idêntico não basta.
- **Regra:** chamadas que precisam dividir cache usam o mesmo schema de saída (ou nenhum). Às vezes o melhor é fundir as duas numa chamada que devolve os problemas e as correções no mesmo schema. Confira a taxa de acerto por chamada no relatório de custo depois de toda mudança de prompt ou schema.

## 2. Etapa com dois modelos aparece com o modelo errado no custo

- **Sintoma:** no relatório, uma etapa barata (Haiku) aparece como Sonnet, com colunas por tipo de token muito maiores que o USD total da etapa.
- **Causa:** a etapa guarda provedor e modelo da **última** chamada, mas soma uso e custo de **todas**. Uma tradução no Haiku seguida de um reparo no Sonnet fica registrada como Sonnet, e recalcular o uso inteiro no preço do Sonnet infla as colunas.
- **Regra:** custo é calculado e gravado por chamada, com o modelo da chamada (`recordCall` em `route.ts`). Relatório soma o USD gravado; não recalcula a partir de tokens e do modelo da etapa. Para saber o modelo, olhe as chamadas.

## 3. `zodOutputFormat` não aceita schema do zod 3

- **Sintoma:** `tsc` falha com `Argument of type 'ZodObject<...>' is not assignable to parameter of type 'ZodType<unknown, unknown, $ZodTypeInternals<...>>'` ao passar um schema para `zodOutputFormat()` de `@anthropic-ai/sdk/helpers/zod`.
- **Causa:** o helper importa `zod/v4`. Um schema criado com `import { z } from 'zod'` na API v3 tem outro tipo interno, mesmo com `zod@3.25` instalado.
- **Regra:** no arquivo que monta o schema da saída estruturada, `import * as z from 'zod/v4'`. O resto do projeto pode continuar na v3; os dois convivem no `zod@3.25+`. Em projeto novo, use zod 4 direto.

## 4. Ferramenta do agente responde ok e não faz nada

- **Sintoma:** o modelo chama `update_text` com `x`, `y` e `maxWidth`, a ferramenta responde ok, e o texto não se mexe.
- **Causa:** o validador MCP do Agent SDK remove campos desconhecidos antes do handler, sem erro. O handler nunca sabe que o modelo pediu algo que não foi aplicado.
- **Regra:** hook `PreToolUse` que compara a entrada crua com o schema e nega com a lista dos campos aceitos (`references/agent-sdk.md`). Validação no handler não pega isso. Teste o hook direto, porque ele só roda na sessão real.

## 5. Merge limpo quebra o validador

- **Sintoma:** depois de um merge que só acusou conflito numa linha de import, toda ferramenta passa a recusar um campo que acabou de ser adicionado ("não tem o campo `contextId`").
- **Causa:** um lado do merge passou a acrescentar o campo em `toolShape(name)`; o outro trouxe um validador que lia `TOOL_SPECS[name].shape`. Cada lado estava certo sozinho, e o Git não acusa divergência semântica.
- **Regra:** schema e validação saem da mesma função. Depois de um merge, leia como o código que chegou usa os dados que o seu lado mudou, e rode a suíte inteira antes de publicar. Um teste "todo campo de `toolShape` passa no hook" pega isso.

## 6. 429 repetido até queimar todas as tentativas

- **Sintoma:** jobs ficam minutos em retry e falham com `RATE_LIMITED`; no painel do provedor, a conta está sem crédito ou bateu o limite de gasto.
- **Causa:** limite de gasto devolve 429 **sem** `retry-after` e continua falhando até alguém liberar a conta. Tratar todo 429 como transitório repete à toa e esconde o problema.
- **Regra:** 429 sem `retry-after` = credencial esgotada: pause a credencial, avise o dono e tente o próximo provedor. Adaptador cujo provedor não manda o cabeçalho num 429 de taxa normaliza para `retryAfterMs: 0`, que significa "repita".

## 7. Retry em dois lugares

- **Sintoma:** uma queda de 1 minuto do provedor vira 15 minutos de espera, e o log mostra o dobro de tentativas.
- **Causa:** o SDK do provedor repete sozinho (`maxRetries` padrão 2) e o app repete por cima.
- **Regra:** `maxRetries: 0` no SDK; repetição só no `route.ts`, com o classificador.

## 8. `LLM_FAKE` ligado em produção

- **Sintoma:** o app em produção entrega conteúdo genérico, sem erro e sem custo no provedor.
- **Causa:** variável de dev copiada para o `.env` de produção.
- **Regra:** `llmFromEnv` recusa `LLM_FAKE=1` com `NODE_ENV=production` e o boot falha. O mesmo vale para qualquer atalho de dev (login mockado, e-mail falso).

## 9. Log do servidor MCP stdio quebra o protocolo

- **Sintoma:** o cliente MCP desconecta logo após iniciar, com erro de parse de JSON.
- **Causa:** um `console.log` (ou o prompt do login) escreveu em stdout, que é o canal do protocolo.
- **Regra:** no servidor stdio, todo log e prompt vai para stderr (`process.stderr.write`, `readline` com `output: process.stderr`). Configure o lint para proibir `console.log` em `apps/mcp`.

## 10. Dois servidores MCP com a mesma sessão se derrubam

- **Sintoma:** com o Claude Desktop e o Claude Code abertos, um deles passa a responder "sessão inválida" e o login some.
- **Causa:** refresh token rotativo com detecção de reuso. Os dois processos renovam com o mesmo refresh, e a API revoga a família inteira.
- **Regra:** lock de processo por pasta de sessão (`acquireLock`). O segundo recusa iniciar com mensagem clara. Para dois acessos na mesma máquina, use outra pasta (`APP_MCP_HOME`).
