# F02 — Eventos e gestão — spec

Ciclo de vida do evento (rascunho → publicado → cancelado), vitrine pública e página de gestão com
endereço próprio por evento. Esta feature define **o que está à venda** e **com qual lotação e
preço**, e provê o ponto de serialização (`SELECT ... FOR UPDATE` no evento) que F03, F04 e o
worker de pagamento reutilizam.

## 1. Regras do brief cobertas

| Regra | O que esta feature garante | Onde |
|---|---|---|
| `R01` | Nome, início no futuro, local, lotação inteira ≥ 1 e preço > 0, validados na criação **e** na edição. | `validateEventInput` em `src/domain/events.ts`; `createEvent`/`updateEvent` em `src/services/events.ts` |
| `R02` | Evento nasce `draft`; só `published` aparece na vitrine e na API; `cancelled` sai. | `DEFAULT 'draft'` na migração; `listEventsOnSale`, `getEventOnSale`, `publishEvent` |
| `R03` | A lotação nunca fica abaixo das vagas ocupadas; aumentar é aceito. | `capacityChangeIsAllowed` + `countOccupiedSeats` dentro da transação de `updateEvent` |
| `R04` | `/organizer/events/{id}` reúne painel, edição, publicação, cancelamento e check-in. | rotas em `src/http/routes/organizer.ts`; `manageEventPage` em `src/http/views/pages.ts` |
| `R11` | Cancelamento de evento publicado é irreversível: sai da vitrine, não vende, não edita, não republica. | `cancelEvent` e as guardas `status === 'cancelled'` em `updateEvent`/`publishEvent` |
| `R13` | A lista traz só os eventos do próprio organizador; o endereço de gestão de evento alheio responde 404 sem nome, números ou ingressos. | `listOrganizerEvents`, `getOwnedEvent`, `lockOwnedEvent` (sempre com `organizer_id` no `WHERE`) |

Regras que F02 **habilita** e que são provadas em outra feature: `R05` (`availableSeats` derivado
de lotação − ocupadas, zero em cancelado), `R07` (o lock do evento é o ponto de serialização da
compra) e `R12` (a receita do painel usa o preço congelado, nunca `events.price_cents`).

## 2. Provê (nomes do PRD)

| Capacidade | Forma concreta |
|---|---|
| `evento` | `EventRecord` em `src/domain/events.ts`; `createEvent(organizerId, input, now?)` e `updateEvent(eventId, organizerId, input, now?)`. |
| `catálogo à venda` | `listEventsOnSale()`: uma consulta `WHERE e.status = 'published'` com subconsulta de ocupadas; serve vitrine e `GET /api/partner/events`. |
| `lock do evento` | `lockOwnedEvent(client, eventId, organizerId)` — `SELECT … FOR UPDATE`; F03/F04/worker fazem o mesmo `FOR UPDATE` na linha de `events` antes de tocar em `tickets`. |
| `cancelamento transacional` | `cancelEvent(eventId, organizerId)`: marca o evento e converte os ingressos (`confirmed` → `refunded`, `pending` → `cancelled`) na mesma transação. |
| `vagas disponíveis` | `availableSeats({ capacity, occupiedSeats, eventStatus })` em `src/domain/tickets.ts`, exposto em `EventWithSeats`. |
| `página de gestão` | `GET /organizer/events/:id` (endereço próprio) + `POST` de edição, `publish`, `cancel` e `checkin`. |

## 3. Consome

- `sessão autenticada`, `guarda de organizador` e `propriedade de recurso` de **F01**:
  `requireOrganizer(request, reply)` e o `null` de `getOwnedEvent` virando 404 em `loadOwned`.
- `vagas ocupadas` de **F03**: `countOccupiedSeats` conta `tickets` com status `pending` ou
  `confirmed` — a coluna e os status são de F03; a contagem e o seu uso são de F02.

## 4. Modelo de dados

Tabela própria (`src/db/migrations/001_init.sql`):

| Coluna de `events` | Tipo / restrição | Por que a restrição existe |
|---|---|---|
| `id` | `text PRIMARY KEY` | `newEventId()` → `evt_` + 10 caracteres; é o endereço da página de gestão. |
| `organizer_id` | `text NOT NULL REFERENCES users (id)` | Único dado de usuário que persiste em evento (contrato F02 → F01); base de R13. |
| `name` | `text NOT NULL` | R01. Limite de 160 caracteres é validado na aplicação, não no banco. |
| `starts_at` | `timestamptz NOT NULL` | Instante em UTC; a hora de parede é interpretada e formatada no fuso `APP_TIME_ZONE`. |
| `venue` | `text NOT NULL` | R01. |
| `capacity` | `integer NOT NULL CHECK (capacity >= 1)` | R01: inteira e mínimo 1. `integer` impede lotação fracionária no banco; a validação de domínio recusa antes. |
| `price_cents` | `integer NOT NULL CHECK (price_cents > 0)` | R01: preço maior que zero. Centavos em inteiro, nunca `float`. |
| `status` | `text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','cancelled'))` | R02: nasce rascunho; o `CHECK` impede estado inventado. |
| `published_at` / `cancelled_at` | `timestamptz` nulos | Marcam quando a transição aconteceu, sem virar um segundo lugar de verdade sobre o status. |
| `created_at` / `updated_at` | `timestamptz NOT NULL DEFAULT now()` | `updated_at` é escrito por `updateEvent`, `publishEvent` e `cancelEvent`. |

Índices: `events_organizer_idx (organizer_id)` para a lista do organizador e
`events_status_idx (status)` para o catálogo à venda.

Colunas de `tickets` que F02 lê ou escreve:

| Coluna | Uso em F02 |
|---|---|
| `status` | `countOccupiedSeats` conta `('pending','confirmed')` (R05); `cancelEvent` escreve `refunded`/`cancelled` (R11). |
| `event_id` | Junta ingresso e evento; `tickets_event_status_idx (event_id, status)` atende à contagem. |
| `price_cents_at_purchase` | F02 **nunca** escreve: é a prova de que mudar `events.price_cents` não altera compra passada. |

## 5. Decisões técnicas

### 5.1 Três status, com cancelamento irreversível

`EVENT_STATUSES = ['draft','published','cancelled']`, `CHECK` igual no banco e `DEFAULT 'draft'`.
Não existe transição de saída de `cancelled`: `updateEvent` devolve `{ reason: 'cancelled' }`,
`publishEvent` devolve `{ reason: 'cancelled' }` e `cancelEvent` devolve
`{ reason: 'already_cancelled' }`. `manageEventPage` troca os formulários por
`data-operations-locked` quando o evento está cancelado.

- **Por quê:** R11 pede irreversibilidade. Três valores cobrem todo o brief e o `CHECK` torna um
  quarto estado erro de banco, não bug silencioso.
- **Alternativa descartada:** booleanos `published`/`cancelled`. Permitiriam a combinação
  impossível "cancelado e publicado" e espalhariam a regra por vários `WHERE`.
- **Alternativa descartada:** permitir "descancelar" com auditoria. R11 é explícita, e a
  reversão exigiria desfazer estornos de ingresso.

### 5.2 `SELECT ... FOR UPDATE` na linha do evento, com ordem de lock `events` → `tickets`

Toda operação que muda vagas ou status começa por `lockOwnedEvent` (`updateEvent`,
`publishEvent`, `cancelEvent`). A compra (`src/services/purchases.ts`), o check-in
(`src/services/checkin.ts`) e o worker (`src/services/payments.ts`) fazem o mesmo `FOR UPDATE` em
`events` **antes** de qualquer `FOR UPDATE` em `tickets`.

- **Por quê:** o lock pessimista serializa as operações do mesmo evento, então a contagem de
  ocupadas lida dentro da transação não envelhece entre a leitura e a escrita (R07/R03). Uma ordem
  de lock única elimina o ciclo que geraria deadlock (invariantes 2 e 3 do `AGENTS.md`).
- **Alternativa descartada:** contador desnormalizado de vagas no evento. Dois lugares de verdade,
  e qualquer ingresso criado fora do serviço desalinharia o contador.
- **Alternativa descartada:** `SERIALIZABLE` com retry. Transformaria conflito em erro `40001` que
  cada canal (vitrine e API) teria de tratar; o lock explícito resolve no mesmo lugar.

### 5.3 Data futura validada na criação **e** na edição, na hora de parede de `APP_TIME_ZONE`

`parseEventForm` em `src/http/routes/organizer.ts` converte o `datetime-local` com
`fromLocalInput(raw, config.timeZone)`; `validateEventInput` rejeita `startsAt === null` e
`startsAt.getTime() <= now.getTime()` — a mesma função roda em `createEvent` e `updateEvent`.
`fromLocalInput` resolve o offset em duas passadas (bordas de horário de verão) e devolve `null`
para data impossível, como `2026-02-31T10:00`.

- **Por quê:** `AC-F02-02` exige rejeição nos dois caminhos, e "no passado" só faz sentido no fuso
  em que o organizador digitou a data (`America/Sao_Paulo` por padrão). O `<=` cobre o "igual ao
  agora" do critério.
- **Alternativa descartada:** validar só na criação. Editar passaria a ser a porta de entrada para
  data no passado.
- **Alternativa descartada:** `new Date(string)` direto. Interpretaria `2026-12-05T21:00` como hora
  local do processo (UTC no container), deslocando o evento em três horas.

### 5.4 Preço em centavos, inteiro, congelado no ingresso

`price_cents integer CHECK (> 0)`; `parsePriceToCents` aceita `100`, `100,50`, `100.50`,
`1.234,56` e `R$ 20` e devolve `null` para zero, negativo ou inválido; `formatBrl` formata na
saída. A compra copia `events.price_cents` para `tickets.price_cents_at_purchase` dentro da
transação.

- **Por quê:** inteiro em centavos elimina erro de ponto flutuante, e o preço congelado faz
  `XF-04` valer: mudar o preço só afeta compras **posteriores**. O passo 9 do fluxo do avaliador
  compra a 100, 100 e 150 e exige receita `R$ 350,00`.
- **Alternativa descartada:** `numeric(10,2)`. Traz conversão de `numeric` para string no driver e
  não resolve nada que centavos já resolvam.
- **Alternativa descartada:** recalcular a receita por `events.price_cents`. Reescreveria o
  histórico a cada edição de preço, quebrando R12 (invariante 6 do `AGENTS.md`).

### 5.5 Capacidade nunca abaixo das ocupadas, conferida **dentro** da transação

Em `updateEvent`, depois do `lockOwnedEvent`, roda `countOccupiedSeats(eventId, client)` e
`capacityChangeIsAllowed(newCapacity, occupied)`; a recusa devolve
`errors.capacity = 'A lotacao nao pode ficar abaixo das N vaga(s) ja ocupada(s).'` e a rota
responde 422 re-renderizando a página de gestão.

- **Por quê:** fora da transação a contagem envelheceria: uma compra concorrente poderia ocupar a
  vaga entre a checagem e o `UPDATE`, criando `occupied > capacity` (R03/R07).
- **Alternativa descartada:** `CHECK` ou trigger no banco comparando lotação e ingressos. Exigiria
  agregação em constraint; o lock já dá a garantia no único lugar que altera a lotação.
- **Nota:** igualar à ocupação é permitido (`capacityChangeIsAllowed(2, 2) === true`); só reduzir
  abaixo é recusado.

### 5.6 Uma única consulta (`listEventsOnSale`) para vitrine e API de parceiros

`listEventsOnSale()` é chamada por `GET /` (`src/http/routes/web.ts`) e por
`GET /api/partner/events` (`src/http/routes/partner.ts`), que só reprojeta os cinco campos do
contrato e formata `startsAt` com `toOffsetIso`.

- **Por quê:** `XF-06` exige que o catálogo da API seja exatamente o da vitrine. Uma consulta só
  torna impossível a vitrine e a API divergirem em filtro de status ou em `availableSeats`.
- **Alternativa descartada:** consulta própria para a API. Dois `WHERE` para a mesma regra R02 —
  o mesmo erro que o PRD proíbe no caminho de compra.
- **Detalhe:** a contagem de ocupadas vai como subconsulta correlacionada na própria linha, então
  a lista não faz N+1. `getOwnedEvent` e `listOrganizerEvents` usam `countOccupiedSeats` por
  evento, porque ali o volume é o de um organizador.

### 5.7 Decisões menores, registradas

- `publishEvent` também recusa publicar com `startsAt` no passado (`reason: 'start_in_past'`), e a
  rota mostra o flash genérico `cannot_publish`.
- `getEventOnSale(id)` devolve `null` para rascunho e cancelado, e `GET /events/:id` responde 404
  com `Este evento não existe ou não está à venda.` — o visitante não descobre rascunho por id.
- Na vitrine, `availableSeats <= 0` troca o formulário de compra pelo texto exato
  `Ingressos esgotados` (`SOLD_OUT_TEXT`), e o formulário só aparece para participante autenticado.
- O resultado dos serviços é um union discriminado (`{ ok: true }` / `{ ok: false, reason }`), e
  não exceção: a rota mapeia cada `reason` para status HTTP e flash.

## 6. Arquivos

| Caminho | Papel |
|---|---|
| `src/services/events.ts` | Transações e consultas: `createEvent`, `updateEvent`, `publishEvent`, `cancelEvent`, `getOwnedEvent`, `listOrganizerEvents`, `listEventsOnSale`, `getEventOnSale`, `countOccupiedSeats`, `lockOwnedEvent`. |
| `src/domain/events.ts` | Domínio puro: status, `isOnSale`, `validateEventInput` (R01), `capacityChangeIsAllowed` (R03). |
| `src/domain/datetime.ts` | Hora de parede ↔ instante: `fromLocalInput`, `toLocalInputValue`, `formatHuman`, `toOffsetIso`. |
| `src/domain/money.ts` | `parsePriceToCents` e `formatBrl` (centavos inteiros). |
| `src/http/routes/organizer.ts` | Área de organizador: lista, criação, página de gestão, edição, `publish`, `cancel` e `checkin` (de F04). |
| `src/http/routes/web.ts` | Vitrine: `GET /` e `GET /events/:id`. |
| `src/http/views/pages.ts` | `showcasePage`, `eventCard`, `organizerEventsPage`, `newEventPage`, `eventFields`, `manageEventPage`. |
| `src/db/migrations/001_init.sql` | Tabela `events`, `CHECK`s de R01/R02 e índices. |
| `tests/unit/domain-events.test.ts` | R01, R02 e R03 no domínio puro. |

## 7. Riscos, armadilhas e divergências

| Risco / armadilha | Como está tratado |
|---|---|
| Lotação ultrapassada por compras simultâneas. | Lock pessimista no evento e contagem dentro da transação (5.2/5.5); provado em `tests/concurrency/seat-limit.test.ts` e pelo invariante global de `tests/integration/seed-harness.test.ts`. |
| Deadlock entre compra, edição, cancelamento, check-in e worker. | Ordem de lock única `events` → `tickets` em todos os cinco caminhos. |
| Data interpretada no fuso do processo (UTC no container). | `fromLocalInput`/`toLocalInputValue` sempre com `config.timeZone`; ida e volta testada em `tests/unit/domain-values.test.ts`. |
| Edição de preço reescrever a receita histórica. | F02 não toca `tickets.price_cents_at_purchase`; o passo 9 do fluxo do avaliador exige `R$ 350,00` depois da mudança de preço. |
| Evento cancelado continuar vendendo por resposta tardia do gateway. | `cancelEvent` roda em uma transação e os status de ingresso `cancelled`/`refunded` são terminais (`canTransition`), então o worker não reverte. |
| Vazar dados de evento de outro organizador. | `organizer_id` no `WHERE` de toda consulta e de `lockOwnedEvent`; `loadOwned` responde 404 genérico. |
| Rascunho descoberto por id na vitrine. | `getEventOnSale` filtra `status !== 'published'` e a rota responde 404. |
| Mensagem de erro de lotação sem acentuação (`A lotacao nao pode ficar abaixo…`), como as de `validateEventInput`. | Conhecido. O `AGENTS.md` exige acentuação exata para as mensagens de R10 (check-in), que estão corretas em `CHECKIN_MESSAGES`; as mensagens de validação de R01/R03 estão sem acento e os testes usam regex tolerante (`/lota..o n.o pode ficar abaixo das 2 vaga/i`). Registrado, não corrigido aqui. |
| **Divergência com o PRD:** `getOwnedEvent` é listada como capacidade de **F01**, mas é implementada em `src/services/events.ts` (arquivo de F02). | Mantido: a assinatura é a do contrato de Wave 1; só o endereço do código difere do PRD. |
| **Divergência com o PRD:** `publishEvent` recusa publicação com data no passado (`start_in_past`), comportamento que nenhum `AC-F02-*` descreve. | Registrado como regra adicional, coerente com R01 e sem conflito com os critérios. |
| **Divergência com o PRD:** a rota `POST /events/:id/purchases` responde a organizador autenticado com o flash `event_not_available` ("Este evento não está à venda."), quando o motivo real é o papel. | Registrado: a mensagem é imprecisa, mas o efeito — organizador não compra pela vitrine — está provado em `access-control.test.ts`. |
