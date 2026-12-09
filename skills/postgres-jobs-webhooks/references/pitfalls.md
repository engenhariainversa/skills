# Pitfalls

Formato: **Sintoma → Causa → Regra.**

## Fila e workers

- **O mesmo job roda duas vezes, em dois containers.** → O SELECT e o UPDATE foram feitos em queries separadas, sem lock. → Claim num único `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) RETURNING`.
- **Um job que derruba o processo roda para sempre.** → A tentativa só contava no fim. → `attempts + 1` no claim.
- **Um post é publicado duas vezes na rede social depois de um deploy.** → O processo morreu entre a chamada externa e a gravação, e o claim abandonado voltou à fila. → Job com efeito externo usa `onAbandoned: 'fail'` (vira `dead` com `INTERRUPTED`), ou manda chave de idempotência para o destino.
- **Um resultado antigo sobrescreve o novo.** → Um worker lento gravou depois que outro retomou o claim. → O `WHERE` da gravação tem `claimedBy` **e** `attempts`. Se `count` vier 0, só loga.
- **Rodadas se acumulam e o banco satura.** → `setInterval` dispara outra rodada com a anterior ainda rodando. → `setTimeout` encadeado + flag `running`.
- **O evento só sai depois do próximo poll (segundos de atraso).** → O kick rodou dentro da transação de quem enfileirou e não viu a linha. → `kick()` depois do commit, e o kick sempre roda de novo em 1,5 s. O poll fica como rede de segurança.
- **A limpeza do histórico trava a tabela.** → `DELETE` único de meses de linhas. → Retenção em lotes de 1000 ids.
- **A tabela-fila fica lenta com o tempo.** → Faltam índices `(status, nextAttemptAt)` e `(status, finishedAt)`, ou a retenção está desligada. → Os dois índices em toda tabela-fila, e retenção ligada.

## Testes

- **Um teste falha de vez em quando com dados de outro teste.** → O teste anterior disparou um job e saiu sem esperar. O `beforeEach` zerou o fake com o job ainda rodando, e o job escreveu no teste seguinte. → Todo teste que dispara trabalho assíncrono (job, fila, SSE, `setImmediate`) espera o **estado terminal** antes de sair. Workers desligados por env, com `drain()` explícito.
- **`did not drain` só na CI.** → Uma etapa pesada (imagem, PDF, encoding) dentro do drain, com orçamento fixo de rodadas × espera, sob CPU limitada. → Teste que não verifica a parte pesada usa um stub sem encoding. O drain recebe `maxRounds` e `timeoutMs` explícitos no teste que precisa de mais.

## Webhooks de saída

- **O integrador recebe evento de uma mudança que não aconteceu.** → O POST foi feito antes do commit, e a transação voltou atrás. → Outbox na mesma transação. O HTTP só sai do worker.
- **O integrador recebe o mesmo evento duas vezes, com ids diferentes.** → Dois caminhos gravaram a mesma mudança. → `idempotencyKey` da ocorrência (`recurso:id:evento:versão`) com unique e `skipDuplicates`.
- **A assinatura não confere no receptor.** → O receptor verificou o JSON re-serializado, ou o emissor reconstruiu o payload no retry. → O emissor grava o payload uma vez e manda os mesmos bytes. O receptor verifica sobre o corpo bruto.
- **O endpoint é desligado mesmo estando saudável.** → A regra era "N falhas seguidas", e entregas paralelas corriam no contador. → Desligar só quando não houve nenhum 2xx desde que o evento que desistiu nasceu (`lastDeliveredAt < event.createdAt`).
- **Um 2xx vira retry eterno.** → A resposta tinha `\u0000`, e o Postgres recusou gravar o `text`. → Tirar os caracteres de controle e limitar a 1 KiB antes de gravar.

## SSRF

- **A URL passa na validação e o servidor chama a rede interna.** → O DNS respondeu público na validação e privado na conexão (rebinding). → Conferir no `lookup` do próprio request e conectar no endereço conferido.
- **`https://[::ffff:127.0.0.1]/` passa.** → A blocklist só olhava IPv6 puro. → Converter IPv4 embutido (mapeado, compatível, NAT64, 6to4) e conferir de novo.
- **`https://exemplo.com` redireciona para `http://169.254.169.254/`.** → O cliente seguiu o redirect. → Não seguir redirect, ou passar cada `Location` pelas duas camadas.

## Webhooks de entrada

- **Um pagamento some.** → O controller respondia 200 mesmo quando a gravação falhava. → 503 só quando a gravação do evento falhou. O resto já está na fila.
- **Um pagamento é marcado como pago sem ter sido pago.** → O estado foi lido do corpo do webhook, e alguém postou um corpo forjado na URL. → O estado vem do `fetch` na API do provedor. O corpo só diz qual objeto olhar.
- **O aviso de "pago" é descartado como duplicado.** → Unique em `(provider, ref)` no evento, e o objeto tinha sido avisado antes como "criado". → O dedupe do evento é por id da **entrega**. O do domínio é por `(provider, providerRef)`, com upsert.
- **A assinatura de um webhook legítimo nunca confere.** → Sem `rawBody: true`, a verificação usava `JSON.stringify(req.body)`. → `NestFactory.create(AppModule, { rawBody: true })` e `req.rawBody`. No Next, `await req.text()`.

## Pagamento e provedores externos

- **A integração quebra sozinha, sem deploy.** → A API do provedor é versionada e a conta usava a versão padrão mais nova, que removeu parâmetros. → Fixe a versão em toda chamada (header de versão) e, ao subir de versão, refaça as fixtures e teste no modo de teste.
- **O "tentar de novo" devolve sempre o mesmo erro.** → A chave de idempotência foi reaproveitada, e o provedor guarda a resposta (erro incluído) por 24 h. → Chave nova a cada tentativa, inclusive na repetição manual.
- **Uma cobrança aparece como paga sem ter sido paga (ou o contrário).** → O status foi lido de uma flag agregada ("tem pagamento", "sessão completa") e não do objeto de pagamento. → Leia o status do objeto de pagamento em si, no provedor.
- **A reconciliação perde pagamentos tardios.** → A janela da listagem usava a data de criação (a hora em que o QR ou o boleto foi gerado), não a da entrada do dinheiro. → Reconcilie pela hora em que o dinheiro entrou (movimentações de saldo), com uma janela que se sobrepõe à anterior.
- **O total do relatório está errado.** → Somou valores de moedas diferentes. A liquidação e a tarifa vêm na moeda da conta, não na do pagamento. → Valor em unidade mínima (centavos) **sempre com a moeda ao lado**. Nunca some entre moedas, e converta explicitamente, guardando a taxa.
- **Um pedido é liberado antes do Pix ou do boleto ser pago.** → O checkout assíncrono fica "complete" quando o QR é gerado. → Só `payment_status: paid` (ou o equivalente do provedor) vira pagamento. Nada que conte sessões completas trata "complete" como pago.
- **Atrás do proxy, um erro do provedor aparece como página de erro do proxy.** → O erro do provedor saiu como 502/504, e o proxy trocou a resposta pela página dele. → Provedor recusou: 422 com código. Provedor fora: 503 com `Retry-After`.
