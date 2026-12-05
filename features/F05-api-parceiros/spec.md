# Spec — F05: API de parceiros

Contrato **fixo** de três rotas HTTP com autenticação por chave (`X-Api-Key`), exercitado pelo
avaliador na linha de comando. A API não tem caminho próprio de compra: ela reaproveita o
`listEventsOnSale()` de F02 e o `purchaseTicket()` de F03, então lotação, preço congelado,
cancelamento, painel e check-in valem para a venda do parceiro exatamente como para a vitrine.

- **Feature:** F05 — API de parceiros
- **Critérios do PRD:** `AC-F05-01` … `AC-F05-08`, mais os cross-feature `XF-06` (`F02 -> F05`) e `XF-08` (`F03 -> F05`)

## Regras do brief cobertas

| Regra | Onde aparece em F05 |
|---|---|
| **R02** | `GET /api/partner/events` lista apenas eventos `published`; rascunho e cancelado não aparecem, e compra em rascunho/cancelado responde 404 `event_not_available`. |
| **R05** | `availableSeats` da listagem é lotação − (pendentes + confirmados); ingresso pendente criado pela API já ocupa vaga. |
| **R06** | A compra cria um ingresso `pending` e responde **202** sem esperar o gateway; cartão fora de 16 dígitos é rejeitado antes de criar o ingresso. |
| **R07** | Sem vaga disponível a compra responde **409** `sold_out`; na rajada de 30 compras simultâneas em lotação 5 saem exatamente 5 × 202 e 25 × 409. |
| **R08** | `GET /api/partner/tickets/{id}` mostra o resultado do gateway (`confirmed` / `declined`) e a vaga liberada pela recusa reaparece em `availableSeats`. |
| **R09** | A resposta da compra traz o `code` de 8 caracteres usado no check-in; a consulta devolve `code`, `status` e `checkedIn`. |
| **R12** | Ingresso vendido pela API conta no painel do organizador e pode receber check-in como qualquer outro. |

## Provê

- `GET /api/partner/events` — eventos à venda com `id`, `name`, `startsAt`, `priceCents`, `availableSeats`.
- `POST /api/partner/events/{eventId}/purchases` — compra de um ingresso, 202 `pending`.
- `GET /api/partner/tickets/{ticketId}` — consulta de ingresso de **qualquer** canal de venda.
- `autenticação por chave` — `X-Api-Key` obrigatório nas três rotas.

## Consome

- `catálogo à venda` e `vagas disponíveis` de **F02** (`listEventsOnSale()`).
- `purchaseTicket(...)` e `ingresso` de **F03** (mais `getTicketById()` para a consulta).
- `chave de parceiro da seed` de **F06** (tabela `partner_api_keys` e `PARTNER_API_KEY`).

**F01 não alimenta F05**: a API usa chave, não sessão. Nenhuma rota de parceiro lê cookie.

---

## Contrato das três rotas

Prefixo `/api/partner`, registrado em `src/http/server.ts`. Todas as respostas são JSON.
Nos exemplos: `API=http://localhost:3000` e `KEY=catraca_demo_partner_key`.

### 1. `GET /api/partner/events`

```bash
curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events"
```

```json
[
  {
    "id": "evt_8c3k1pd0zq",
    "name": "E1 — Jazz no Porão",
    "startsAt": "2027-01-03T21:00:00-03:00",
    "priceCents": 10000,
    "availableSeats": 2
  }
]
```

- Array puro (sem envelope, sem paginação), ordenado por `starts_at` e, em empate, por `id`.
- Exatamente **cinco** campos por item, nem um a mais.
- `priceCents` é inteiro em centavos — nunca string formatada.
- `availableSeats` é inteiro ≥ 0, recalculado a cada requisição.
- Lista vazia é `[]` com status 200.

### 2. `POST /api/partner/events/{eventId}/purchases`

```bash
curl -s -X POST -H "X-Api-Key: $KEY" -H 'content-type: application/json' \
  -d '{"buyerEmail":"parceiro@example.com","cardNumber":"4000000000000001"}' \
  "$API/api/partner/events/evt_8c3k1pd0zq/purchases"
```

```json
{ "ticketId": "tkt_7hx2m4a9bq", "code": "H7KQ2M9T", "status": "pending" }
```

- Status **202**. `status` é sempre `"pending"` na resposta: o gateway é chamado depois, pelo worker.
- `buyerEmail` e `cardNumber` são os únicos campos lidos; campos extras são ignorados.
- `cardNumber` precisa ter exatamente 16 dígitos. O PAN não é persistido: `payment_jobs` guarda
  só o token mascarado `************0001`.
- Não existe campo de quantidade: uma compra = um ingresso.

### 3. `GET /api/partner/tickets/{ticketId}`

```bash
curl -s -H "X-Api-Key: $KEY" "$API/api/partner/tickets/tkt_7hx2m4a9bq"
```

```json
{
  "ticketId": "tkt_7hx2m4a9bq",
  "code": "H7KQ2M9T",
  "eventId": "evt_8c3k1pd0zq",
  "status": "confirmed",
  "checkedIn": false
}
```

- Exatamente **cinco** campos. `status` ∈ `pending | confirmed | declined | cancelled | refunded`.
- `checkedIn` é booleano separado do `status` — check-in não é status.
- Serve ingressos dos **dois** canais: o id de um ingresso comprado na vitrine também responde aqui.

### Tabela de erros

| Situação | Status | Corpo |
|---|---|---|
| `X-Api-Key` ausente, vazia ou desconhecida (nas três rotas) | `401` | `{"error":"unauthorized"}` |
| Corpo que não é objeto JSON, JSON malformado, corpo vazio, `buyerEmail` ausente/mal formado, `cardNumber` fora de 16 dígitos | `422` | `{"error":"invalid_request"}` |
| Evento inexistente, em rascunho ou cancelado | `404` | `{"error":"event_not_available"}` |
| Lotação esgotada | `409` | `{"error":"sold_out"}` |
| Ingresso inexistente na consulta | `404` | `{"error":"ticket_not_found"}` |
| Falha interna | `500` | `{"error":"internal_error"}` |

Erro de framework com status < 500 sob o prefixo de parceiros é normalizado pelo
`setErrorHandler`: em `POST` vira `422 invalid_request` (é, pelo contrato, corpo inválido); nos
outros métodos vira `{"error":"bad_request"}` mantendo o status original.

### Ordem de verificação

Na compra, cada camada só é alcançada se a anterior passou:

| # | Verificação | Onde roda | Resposta |
|---|---|---|---|
| 1 | Chave de parceiro | hook `onRequest` do plugin, **antes** do parsing do corpo | `401 unauthorized` |
| 2 | Corpo (objeto, e-mail, 16 dígitos) | handler, **antes** de qualquer consulta ao banco | `422 invalid_request` |
| 3 | Evento disponível | `purchaseTicket()`, após o `SELECT ... FOR UPDATE` do evento | `404 event_not_available` |
| 4 | Vaga livre (R05/R07) | `purchaseTicket()`, após contar pendentes + confirmados | `409 sold_out` |
| 5 | — | cria ingresso `pending` + job de pagamento na mesma transação | `202` |

Consequências testadas: corpo inválido em evento inexistente responde **422** (não 404); corpo
inválido em evento esgotado responde **422** (não 409); corpo malformado sem chave responde
**401** (nunca 422). Na consulta a ordem é apenas `401` → `404 ticket_not_found`.

---

## Decisões técnicas

| Decisão | Por quê | Alternativa descartada |
|---|---|---|
| Chave verificada em hook **`onRequest`** do plugin, que roda antes do parsing do corpo | `AC-F05-04` exige que a chave venha antes de qualquer validação de corpo. Em `onRequest` o corpo ainda não foi lido, então uma requisição sem chave e com JSON quebrado responde `401` e nunca `422`. | Validar a chave dentro de cada handler: o corpo já teria sido parseado, e um corpo malformado sem chave vazaria `422`/`400` antes do `401`. |
| **Parser tolerante** substituindo o parser JSON embutido do Fastify | O parser nativo rejeita `{"buyerEmail":` com `400 FST_ERR_CTP_INVALID_JSON`, que não existe no contrato. O parser tolerante entrega `undefined` ao handler, que responde `422 invalid_request`. O catch-all `*` cobre content-types não registrados e requisições sem `Content-Type`. | Deixar o parser nativo e traduzir o erro só no `setErrorHandler`: funciona para JSON quebrado, mas deixa a tradução dependente do código de erro interno do framework em vez de uma decisão do handler. O `setErrorHandler` continua como rede de segurança (ex.: `bodyLimit`). |
| Rotas registradas **depois** de `setErrorHandler` e `setNotFoundHandler` | Em Fastify cada plugin encapsula o próprio contexto e **herda o handler vigente no momento do registro**. Registrando antes, a API de parceiros ficava com o handler padrão e devolvia o erro HTML/JSON do framework em vez do corpo do contrato. | Registrar as rotas primeiro (ordem "natural" de leitura) e confiar que os handlers definidos depois valeriam para todo mundo — não valem. |
| Reuso do **mesmo** `purchaseTicket()` da vitrine | Invariante nº 1 do projeto e exigência de `AC-F05-08`: a compra pela API precisa valer "exatamente como" a da vitrine para lotação, painel, check-in e cancelamento. Um segundo caminho seria uma segunda regra de R07. | Um serviço `partnerPurchase()` dedicado, mais simples de otimizar e impossível de manter em paridade. |
| `startsAt` em ISO-8601 **com offset**, via `toOffsetIso(date, config.timeZone)` | `2027-01-03T21:00:00-03:00` é inequívoco para o parceiro e preserva a hora de parede do evento; o banco guarda `timestamptz` em UTC. | Devolver `Date.toISOString()` (sempre `Z`): o parceiro teria de conhecer `APP_TIME_ZONE` para saber a hora real do show. |
| `priceCents` inteiro em centavos | Evita ponto flutuante em dinheiro e dispensa o parceiro de interpretar formatação brasileira. A coluna `events.price_cents` é `integer NOT NULL CHECK (price_cents > 0)`. | `price: "R$ 100,00"` ou um float `100.0`. |
| `availableSeats` vindo da definição de R05 | É a mesma função `availableSeats()` do domínio usada pelo painel e pela vitrine: lotação − (pendentes + confirmados), e zero em evento cancelado. Um pendente já tira a vaga da listagem. | Contar só confirmados: a listagem anunciaria vaga que o pendente já tomou e a compra seguinte levaria `409`. |
| Chave aceita da configuração **e** da tabela `partner_api_keys` | `PARTNER_API_KEY` faz a API funcionar em um clone limpo mesmo antes da seed; a tabela permite cadastrar parceiros adicionais sem reiniciar o processo. A seed garante a chave de demonstração nas duas pontas. | Só a variável de ambiente (nenhum parceiro novo sem reiniciar) ou só a tabela (API quebrada antes da seed rodar). |
| Compras pela API com `participant_id` **nulo** | `AC-F05-07`: venda de parceiro não pertence a conta nenhuma e não pode aparecer em "Meus ingressos". A coluna `tickets.participant_id` é nullable justamente por isso. | Vincular a um usuário técnico "parceiro": o ingresso apareceria em um "Meus ingressos" real e a consulta da API viraria dado de sessão. |
| Sem paginação, filtro ou busca na listagem | Fora de escopo declarado no PRD; o avaliador compara a lista inteira. | Paginação com cursor, que acrescentaria campos ao contrato de cinco campos. |

---

## Arquivos

| Caminho | O que contém |
|---|---|
| `src/http/routes/partner.ts` | As três rotas, o hook `onRequest` da chave e o `isKnownKey()` que consulta `partner_api_keys`. |
| `src/http/server.ts` | Parser tolerante, `setErrorHandler`/`setNotFoundHandler` e a ordem de registro (`PARTNER_PREFIX = '/api/partner'`). Compartilhado com F01/F02. |
| `src/domain/cards.ts` | `isValidCardNumber` (16 dígitos), `isValidEmail`, `normalizeCardNumber`, `maskCardNumber`. |
| `src/domain/datetime.ts` | `toOffsetIso` — formatação de `startsAt` com offset. |
| `src/services/events.ts` | `listEventsOnSale()` consumido pela listagem (provido por F02). |
| `src/services/purchases.ts` | `purchaseTicket()` e `getTicketById()` consumidos pela compra e pela consulta (providos por F03). |
| `src/db/migrations/001_init.sql` | Tabela `partner_api_keys (id, name, api_key UNIQUE, created_at)` e `tickets.participant_id` nullable. |
| `tests/integration/partner-api.test.ts` | Autenticação, os cinco campos de cada rota e a ordem dos erros. |
| `tests/integration/cross-channel.test.ts` | `XF-08`: os dois canais na mesma lotação, painel e check-in. |
| `tests/helpers/http.ts` | `partnerRequest`, `partnerPurchase`, `partnerTicket`, `buyViaPartner`, `listPartnerEvents`. |

---

## Riscos e armadilhas

| Risco | Como foi mitigado |
|---|---|
| JSON malformado respondendo `400 FST_ERR_CTP_INVALID_JSON` em vez de `422` | Parser tolerante no lugar do parser nativo, com teste dedicado enviando `{"buyerEmail": `. |
| Corpo quebrado **sem** chave respondendo `422` antes do `401` | Checagem de chave em `onRequest`; teste "a chave vem antes de qualquer validação de corpo" envia `{ isso nao e json` sem cabeçalho e exige `401`. |
| Rotas registradas antes dos handlers herdarem o contexto errado | Registro das rotas movido para o fim de `buildServer()`, com comentário no código explicando a encapsulação do Fastify. |
| Remover o parser JSON global quebrar os formulários da vitrine | O catch-all `*` é adicionado **depois** de `@fastify/formbody`, que mantém o parser próprio de `application/x-www-form-urlencoded`; os testes de vitrine e organizador rodam na mesma suíte. |
| Campo a mais na resposta reprovando `AC-F05-02`/`AC-F05-06` | Os testes comparam `Object.keys(body).sort()` com a lista exata dos cinco campos, em vez de só checar presença. |
| Colisão do `code` de 8 caracteres sob rajada | `UNIQUE INDEX tickets_code_key` no banco; `purchaseTicket` retenta até 6 vezes com `SAVEPOINT`, e só em violação de unicidade. |
| Vazamento de dado de outro organizador pela API | A API só expõe eventos `published` e ingressos por id opaco (`tkt_` + 10 caracteres aleatórios); nenhuma rota de parceiro aceita `organizer_id` nem devolve nome de comprador. |
| Dois caminhos de compra divergindo com o tempo | Nenhum `INSERT INTO tickets` em `src/http/routes/partner.ts`; o arquivo não importa `pool` para escrever, apenas para consultar a chave. |
| Requisição sem `Content-Type` caindo em `415` do framework | Parser `*` registrado como catch-all. |
| Endereço sob `/api/` sem rota correspondente devolvendo HTML | O `setNotFoundHandler` responde `{"error":"not_found"}` para qualquer caminho iniciado por `/api/`. Esse caminho fica fora do plugin de parceiros, portanto fora das três rotas do contrato. |
