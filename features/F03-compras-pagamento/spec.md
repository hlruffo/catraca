# F03 — Compras e pagamento assíncrono — spec

A compra de um ingresso e o ciclo do gateway. Um único `purchaseTicket()` serve vitrine e API de
parceiros: ele trava a linha do evento, conta as vagas ocupadas, cria o ingresso `pending` e
enfileira o pagamento na mesma transação. A chamada ao gateway (2 a 40 s) fica fora de qualquer
transação, num worker em processo separado, e só é aplicada se o ingresso ainda estiver `pending`.

## Regras do brief cobertas

| Regra | Como esta feature a materializa |
|---|---|
| R02 | `purchaseTicket` só vende evento `published`; rascunho, cancelado e inexistente caem no mesmo `reason: 'event_not_available'`. |
| R03 | `tickets.price_cents_at_purchase` congela `events.price_cents` lido dentro da transação da compra. |
| R05 | Vagas ocupadas = `count(*)` de ingressos `pending` + `confirmed`; a recusa devolve a vaga sem apagar linha. |
| R06 | O ingresso nasce `pending` e a resposta sai sem esperar o gateway (vitrine redireciona, API responde 202). |
| R07 | `SELECT ... FOR UPDATE` na linha do evento serializa as compras do mesmo evento; sem vaga, `reason: 'sold_out'`. |
| R08 | `src/gateway/simulator.ts` decide pelo final do cartão com as latências do brief; o worker aplica o resultado. |
| R09 | `newTicketCode()` gera 8 caracteres; unicidade garantida pelo índice `tickets_code_key`. |
| R11 | `declined`, `cancelled` e `refunded` são terminais: a resposta tardia do gateway é registrada como `ignored_late`. |
| R12 | Ingresso de qualquer canal é a mesma linha em `tickets`, então conta igual no painel de F04. |

## Provê

- `purchaseTicket(...)` — serviço único de compra, usado **igualmente** pela vitrine e pela API de parceiros.
- `ingresso` — código único, status, `checkedIn` e `price_cents_at_purchase` (preço congelado na compra).
- `vagas ocupadas` — contagem de pendentes + confirmados (R05).
- `fila de pagamento` — `payment_jobs`, criada na mesma transação da compra (nenhum pendente sem job, nenhum job sem ingresso).
- `worker de pagamento` — processo separado: reserva o job, chama o gateway fora de transação, aplica o resultado só se o ingresso ainda estiver `pending`.
- `gateway simulado` — serviço separado que decide pelo final do cartão, com as latências do brief.

## Consome

- `evento`, `catálogo à venda`, `lock do evento` e `cancelamento transacional` de **F02**.
- `identidade do comprador da vitrine` de **F01**.

## Modelo de dados

### `tickets`

| Coluna | Tipo | Restrição e por quê |
|---|---|---|
| `id` | `text` PK | `tkt_` + 10 caracteres (`newTicketId`). Id de API, legível em log. |
| `code` | `text NOT NULL` | Índice único `tickets_code_key`: R09 exige código único, e é por ele que o check-in encontra o ingresso. |
| `event_id` | `text NOT NULL REFERENCES events (id)` | Ingresso órfão não pode existir; é o que liga vaga, painel e check-in. |
| `participant_id` | `text REFERENCES users (id)` | **Nulável de propósito**: compra pela API não pertence a conta alguma e não aparece em "Meus ingressos". |
| `buyer_email` | `text NOT NULL` | Identifica o comprador nos dois canais sem exigir conta. |
| `channel` | `text NOT NULL CHECK (channel IN ('storefront','partner'))` | Só rotula a origem. A regra de lotação é a mesma, então não pode virar um segundo caminho de compra. |
| `status` | `text NOT NULL CHECK (... 5 valores)` | O CHECK impede que um status inventado passe a contar (ou deixar de contar) vaga. |
| `price_cents_at_purchase` | `integer NOT NULL CHECK (> 0)` | R03/R12: receita histórica. Ler `events.price_cents` no painel daria o preço de hoje, não o pago. |
| `checked_in` / `checked_in_at` | `boolean NOT NULL DEFAULT false` / `timestamptz` | R10/R12: check-in não é status; é informação à parte, consumida por F04. |

Índices: `tickets_event_status_idx (event_id, status)` existe para a contagem de vagas ocupadas, que
roda dentro do lock em toda compra; `tickets_participant_idx` serve "Meus ingressos".

### `payment_jobs`

| Coluna | Restrição e por quê |
|---|---|
| `ticket_id` | `NOT NULL UNIQUE REFERENCES tickets (id)`: um job por ingresso. O `UNIQUE` torna impossível cobrar duas vezes o mesmo ingresso. |
| `card_token` | `NOT NULL CHECK (card_token ~ '^\*{12}[0-9]{4}$')`: o banco **recusa** qualquer coisa que não seja máscara de 12 asteriscos + 4 dígitos. É a última linha de defesa contra persistir PAN. |
| `status` | `CHECK (status IN ('queued','processing','done','failed'))`: `queued` é o único estado reservável. |
| `attempts` | Contador incrementado na reserva; comparado com `WORKER_MAX_ATTEMPTS` (3). |
| `gateway_result` | `CHECK (... IN ('approved','declined'))`: resposta crua do gateway, guardada separada do efeito. |
| `applied_effect` | `CHECK (... IN ('confirmed','declined','ignored_late'))`: o efeito aplicado ao ingresso. `ignored_late` é a prova auditável de R11. |

Guardar resposta e efeito em colunas distintas é deliberado: numa resposta tardia
`gateway_result = 'approved'` convive com `applied_effect = 'ignored_late'`, e o `last_error`
registra o status que barrou a transição.

## Decisões técnicas

### 1. Lotação por lock pessimista na linha do evento

`purchaseTicket` abre a transação com
`SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE` e só depois conta as
vagas ocupadas. Esse é o ponto de serialização de R07: toda compra do **mesmo** evento espera no
lock, e a contagem lida dentro da transação não envelhece entre o `SELECT` e o `INSERT`.

Alternativas descartadas:

| Alternativa | Por que foi descartada |
|---|---|
| Contar e inserir sem lock | É exatamente a corrida que R07 proíbe: 30 transações leem "4 ocupadas", todas concluem que há vaga e inserem. Lotação estourada. |
| `CHECK` no banco | `CHECK` não consulta outra tabela; não existe `CHECK` que compare `count(tickets)` com `events.capacity`. Seria preciso trigger + lock — o mesmo lock, com menos clareza. |
| Transação `SERIALIZABLE` | Funcionaria, mas o perdedor da corrida recebe um **erro de serialização** (`40001`), não uma recusa de negócio. A API teria de traduzir `40001` em 409 ou retentar, e R07 exige 409 `sold_out` determinístico. |
| Lock consultivo (`pg_advisory_xact_lock`) | Mesmo efeito do `FOR UPDATE`, mas sem relação com a linha que realmente guarda a lotação: duas convenções de chave diferentes passam a poder divergir. |

### 2. Ordem de lock única `events` → `tickets`

Compra, edição, publicação, cancelamento, check-in e worker pegam os locks nessa ordem. Em
`applyGatewayResult` isso aparece explícito: primeiro um `SELECT event_id FROM tickets` **sem**
`FOR UPDATE` (leitura simples, não adquire lock) só para descobrir o evento, depois
`SELECT id FROM events ... FOR UPDATE` e só então `SELECT status FROM tickets ... FOR UPDATE`.
Sem ordem única não há ciclo impossível — e o cancelamento de F02, que trava o evento e atualiza
muitos ingressos de uma vez, cruzaria com o worker em sentido oposto.

### 3. `payment_jobs` criado na mesma transação da compra

O `INSERT` em `payment_jobs` é o passo 6 da **mesma** transação que insere o ingresso. Logo, não
existe ingresso pendente sem job (vaga presa para sempre) nem job sem ingresso (FK impede). A
alternativa — enfileirar depois do commit, ou num broker externo — abre a janela entre commit e
enfileiramento: uma queda ali deixaria a vaga ocupada sem ninguém para resolver.

### 4. Worker em processo separado, com três passos curtos

`src/bin/worker.ts` é outro processo (serviço `worker` no `compose.yaml`). `startWorker()` faz um
`tick()` a cada `WORKER_POLL_INTERVAL_MS` (150 ms) e divide o ciclo em três passos:

1. **Reserva** — `claimJobs(limit)`: um `UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED LIMIT $1)`
   marca os jobs como `processing` e incrementa `attempts`. `SKIP LOCKED` permite vários workers
   (ou várias tarefas do mesmo worker, até `WORKER_CONCURRENCY = 32`) sem processar o job duas vezes.
2. **Chamada ao gateway** — `authorize(job)` faz `POST /authorize` **sem nenhuma transação aberta**.
   No modo padrão isso leva de 2 a 40 s; `AbortSignal.timeout(GATEWAY_TIMEOUT_MS)` (60 s) limita a espera.
3. **Aplicação condicional** — `applyGatewayResult(job, result)`: transação curta que só muda o
   ingresso se `canTransition(previousStatus, target)` for verdadeiro.

Alternativa descartada: chamar o gateway dentro da transação da compra. Seguraria o lock do evento
por até 40 s, serializando o evento inteiro atrás de um cartão lento, e violaria R06.

### 5. Status terminais e `applied_effect = 'ignored_late'` (R11)

`ALLOWED_TRANSITIONS` em `src/domain/tickets.ts` só permite `pending → confirmed|declined|cancelled`
e `confirmed → refunded`. `declined`, `cancelled` e `refunded` não têm saída. Quando o cancelamento
do evento chega antes da resposta do gateway, `canTransition('cancelled', 'confirmed')` é `false`:
o job é fechado com `applied_effect = 'ignored_late'`, `gateway_result` com a resposta crua e
`last_error = 'resposta tardia ignorada (status=...)'` — **sem tocar no ingresso**. Ingresso
inexistente cai no mesmo caminho (`previousStatus = null`).

A alternativa de só "ignorar" a resposta sem registrar nada tornaria R11 inauditável: não haveria
como distinguir "o gateway nunca respondeu" de "respondeu depois e foi descartado".

### 6. Cartão validado antes do ingresso e nunca persistido

`isValidCardNumber` (`/^\d{16}$/`) roda **antes** de `purchaseTicket` nos dois canais:
`src/http/routes/web.ts` redireciona com `flash=invalid_card` e `src/http/routes/partner.ts`
responde 422 `invalid_request`. Dentro de `purchaseTicket` a primeira linha é
`maskCardNumber(input.cardNumber)` → `************1234`; o PAN existe apenas como argumento em
memória e nunca chega a um `INSERT`. O CHECK de `payment_jobs.card_token` recusa qualquer tentativa
futura de gravar o número inteiro, e o gateway devolve só `last4`.

Alternativa descartada: validar o cartão dentro de `purchaseTicket`. O ingresso já teria sido criado
(ou a transação precisaria ser desfeita) e o número completo passaria a circular mais perto do banco
sem necessidade — o gateway simulado só precisa dos 4 últimos dígitos.

### 7. Código de ingresso com retry por `SAVEPOINT`

`newTicketCode()` sorteia 8 caracteres de um alfabeto de 32 sem `0/O/1/I`. O `INSERT` do ingresso
roda entre `SAVEPOINT ticket_insert` e `RELEASE SAVEPOINT ticket_insert`; em erro, há
`ROLLBACK TO SAVEPOINT` e, **somente** se o código do erro for `23505` (violação de unicidade), um
novo código é sorteado — até 6 tentativas. Qualquer outro erro é relançado.

O `SAVEPOINT` existe porque em PostgreSQL um erro aborta a transação inteira: sem ele, uma colisão
de código mataria a compra junto com o `payment_jobs` e o lock. Alternativa descartada: pré-checar
`SELECT ... WHERE code = $1` — é uma corrida, e o índice único precisaria ser respeitado de qualquer
forma. O banco decide; o código só reage.

### 8. Três tentativas no worker e depois recusa

Erro de rede ou resposta inesperada do gateway chama `requeueJob` (volta a `queued`, guarda o
`last_error`) enquanto `job.attempts < WORKER_MAX_ATTEMPTS` (3). Esgotadas as tentativas,
`failJob` aplica `declined` e marca o job como `failed`. É uma escolha explícita: um pendente eterno
prenderia a vaga e quebraria R05/R07 para todos os outros compradores. Perder uma venda é preferível
a perder a lotação.

### 9. Gateway como serviço separado, com dois perfis de latência

`src/gateway/server.ts` é um Fastify próprio (`GET /health`, `GET /config`, `POST /authorize`),
serviço `gateway` no Compose. O perfil `default` é a tabela do brief, caractere a caractere:

| Final do cartão | Resultado | Latência (perfil `default`) |
|---|---|---|
| `0001` | `approved` | 2 000–5 000 ms |
| `0002` | `declined` | 2 000–5 000 ms |
| `0003` | `approved` | 30 000–40 000 ms |
| `0004` | `declined` | 30 000–40 000 ms |
| qualquer outro | `declined` | 2 000–5 000 ms |

O perfil `fast` existe **apenas** em `compose.test.yaml`, para os gates. Ele muda só a latência
(20–60 ms para os rápidos, 2 500–3 200 ms para os lentos) e **nunca** o resultado — a distinção
"cartão rápido × cartão lento" é preservada porque os testes de cancelamento dependem de uma
resposta que chega depois. `tests/unit/gateway-simulator.test.ts` trava as duas tabelas: se alguém
encurtar a latência do modo padrão "para facilitar os testes", o gate quebra.

`decide()` lê apenas os 4 últimos caracteres, então aceita indiferentemente o PAN ou o token
mascarado — é o que permite o worker chamar o gateway sem nunca ter visto o número do cartão.

## Arquivos da feature

| Arquivo | O que é |
|---|---|
| `src/services/purchases.ts` | `purchaseTicket` (lock, contagem, ingresso, job) e as leituras de ingresso (`getTicketById`, `listParticipantTickets`, `listEventTickets`). |
| `src/services/payments.ts` | `claimJobs`, `applyGatewayResult`, `requeueJob`, `failJob` — as transações curtas do worker. |
| `src/worker/index.ts` | `startWorker()`: laço de polling, chamada ao gateway fora de transação, log estruturado. |
| `src/bin/worker.ts` | Entrada do processo worker (espera o banco, roda migrations, encerra em SIGTERM/SIGINT). |
| `src/gateway/simulator.ts` | Tabelas `default`/`fast`, `decide`, `pickDelayMs`, `describeTable`. |
| `src/gateway/server.ts` | Serviço HTTP do gateway simulado. |
| `src/bin/gateway.ts` | Entrada do processo gateway. |
| `src/domain/cards.ts` | `isValidCardNumber`, `normalizeCardNumber`, `maskCardNumber`, `cardLast4`, `isValidEmail`. |
| `src/domain/tickets.ts` | Status, `occupiesSeat`, `ALLOWED_TRANSITIONS`/`canTransition`, `availableSeats` (compartilhado com F04). |
| `src/domain/ids.ts` | `newTicketId`, `newTicketCode`, `normalizeTicketCode`. |
| `src/db/migrations/001_init.sql` | Tabelas `tickets` e `payment_jobs` com os CHECKs e índices acima. |
| `src/http/routes/web.ts` | `POST /events/:id/purchases`: sessão, cartão, `purchaseTicket`, redirecionamento. |
| `src/config.ts` | `gateway.*` e `worker.*` (perfil, timeout, concorrência, polling, tentativas). |

## Riscos e armadilhas

| Risco | Mitigação |
|---|---|
| Teste de concorrência que passa por sorte. | `tests/concurrency/seat-limit.test.ts` roda `CONCURRENCY_ROUNDS` (4) rodadas em eventos **novos**, exige 5×202 e 25×409 e **nenhuma** outra resposta, e confere no banco que existem exatamente 5 ingressos. |
| Lock do evento segurado durante a espera do gateway. | O ciclo do worker é quebrado em três passos; a chamada HTTP acontece sem transação aberta. |
| Deadlock entre worker e cancelamento. | Ordem de lock única `events` → `tickets` nas duas pontas. |
| Resposta tardia "ressuscitando" ingresso cancelado. | Status terminais + `canTransition`; o efeito vira `ignored_late`. Provado em `tests/integration/cancellation.test.ts` (passo 14). |
| Vaga presa por job que nunca conclui. | 3 tentativas e `failJob` tratando como recusa; a vaga volta porque `declined` não ocupa (R05). |
| Pool de conexões estourado na rajada. | `max_connections=200` no Postgres, `DATABASE_POOL_MAX=40` na API e `12` no worker; as 30 compras simultâneas cabem. |
| Dois caminhos de compra divergindo. | Vitrine e API chamam o mesmo `purchaseTicket`; `tests/integration/cross-channel.test.ts` prova que os dois canais somam na mesma lotação. |
| PAN vazando para o banco ou para o log. | Máscara na entrada do serviço, CHECK na coluna, `cardLast4` no log do worker, `last4` na resposta do gateway. |
| Cobrança dupla do mesmo ingresso. | `payment_jobs.ticket_id` é `UNIQUE`; `claimJobs` usa `FOR UPDATE SKIP LOCKED` e só reserva `queued`. |
| Latência "ajustada" para o teste passar. | O perfil `fast` vive só em `compose.test.yaml`; o teste unitário trava a tabela do perfil `default` e o gate de artefatos recusa `fast` no `compose.yaml`. |
