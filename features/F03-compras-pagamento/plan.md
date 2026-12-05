# F03 — Compras e pagamento assíncrono — plano

Wave 2, sequencial. Depende do `lock do evento` de F02 já estabilizado: F03 é o coração de R07 e
não se divide sem risco. A ordem abaixo é a ordem em que foi executado — o gateway e o domínio puro
primeiro, porque são testáveis sem banco; a prova de concorrência por último, porque só vale com o
produto no ar.

## Etapa 1 — Vocabulário de status e transições

- **Objetivo:** fixar os cinco status, quem ocupa vaga (R05) e quais transições existem (R08/R11),
  tudo em função pura, sem I/O.
- **Arquivos:** `src/domain/tickets.ts` (`TICKET_STATUSES`, `TICKET_STATUS_LABELS`,
  `OCCUPYING_STATUSES`, `occupiesSeat`, `ALLOWED_TRANSITIONS`, `canTransition`, `availableSeats`),
  `tests/unit/domain-tickets.test.ts`.
- **Gate:** `npm run test:unit` — `declined`, `cancelled` e `refunded` recusam **toda** transição de
  saída; `availableSeats` devolve 0 em evento cancelado e nunca negativo.

## Etapa 2 — Gateway simulado como serviço separado

- **Objetivo:** tabela do brief por final do cartão, em processo próprio, sem chave real.
- **Arquivos:** `src/gateway/simulator.ts`, `src/gateway/server.ts`, `src/bin/gateway.ts`,
  `src/config.ts` (bloco `gateway`), serviço `gateway` em `compose.yaml`,
  `tests/unit/gateway-simulator.test.ts`.
- **Gate:** `npm run test:unit` — os sete casos de `decide(...)` batem resultado e faixa de latência;
  o perfil `fast` tem resultado **idêntico** ao `default` para todos os finais e preserva a distinção
  rápido × lento. `GET /config` do gateway expõe o perfil ativo e a tabela.

## Etapa 3 — Cartão: validação na borda e máscara

- **Objetivo:** 16 dígitos exigidos **antes** de criar o ingresso, nos dois canais; PAN nunca
  persistido.
- **Arquivos:** `src/domain/cards.ts`, `src/db/migrations/001_init.sql` (CHECK de
  `payment_jobs.card_token`), `tests/unit/domain-values.test.ts`.
- **Gate:** `npx tsc --noEmit` + `npm run test:unit`; e, no banco,
  `INSERT INTO payment_jobs (..., card_token, ...) VALUES (..., '4000000000000001', ...)` é recusado
  pelo CHECK `^\*{12}[0-9]{4}$`.

## Etapa 4 — Esquema de `tickets` e `payment_jobs`

- **Objetivo:** restrições que sustentam R09 (código único), R03/R12 (preço congelado) e a relação
  um-para-um entre ingresso pendente e job.
- **Arquivos:** `src/db/migrations/001_init.sql`.
- **Gate:** `npm run migrate` roda duas vezes seguidas sem erro (tudo `IF NOT EXISTS`);
  `tickets_code_key` e `payment_jobs.ticket_id UNIQUE` existem no `\d` das tabelas.

## Etapa 5 — `purchaseTicket`: lock, contagem, ingresso e job

- **Objetivo:** a porta única de compra. `FOR UPDATE` no evento, contagem de ocupadas, ingresso
  `pending` com `price_cents_at_purchase`, `payment_jobs` na mesma transação, retorno imediato.
- **Arquivos:** `src/services/purchases.ts`, `src/domain/ids.ts` (`newTicketId`, `newTicketCode`).
- **Gate:** `npx tsc --noEmit`; `PurchaseResult` só admite `event_not_available` e `sold_out` como
  motivos de recusa (o compilador fecha a união).

## Etapa 6 — Os dois canais chamando o mesmo serviço

- **Objetivo:** vitrine e API de parceiros com a mesma regra de lotação e a mesma recusa.
- **Arquivos:** `src/http/routes/web.ts` (`POST /events/:id/purchases`),
  `src/http/routes/partner.ts` (`POST /api/partner/events/:eventId/purchases`),
  `src/http/views/pages.ts` (`SOLD_OUT_TEXT`, formulário de compra, dica dos finais de cartão).
- **Gate:** `npm run test:integration` — `tests/integration/cross-channel.test.ts`: as duas compras
  somam na mesma lotação, `availableSeats` cai para 1 e a receita do painel vira `R$ 80,00`; cartão
  de 3 dígitos na vitrine redireciona com `flash=invalid_card` e **não** cria ingresso.

## Etapa 7 — Worker e aplicação condicional do resultado

- **Objetivo:** reservar job, chamar o gateway fora de transação, aplicar só em ingresso `pending`.
- **Arquivos:** `src/services/payments.ts`, `src/worker/index.ts`, `src/bin/worker.ts`, serviço
  `worker` em `compose.yaml`, `src/config.ts` (bloco `worker`).
- **Gate:** `npm run test:integration` — `tests/integration/evaluator-flow.test.ts` passo 5 (cartão
  `0001` confirma em até 5 s) e passo 8 (cartão `0004` recusa e a vaga volta);
  `tests/integration/cancellation.test.ts` passo 14 (resposta tardia não altera `cancelled` nem
  `refunded`).

## Etapa 8 — Prova de concorrência (R07)

Teste de concorrência que passa uma vez não prova nada: uma única rodada bem-sucedida é
indistinguível de sorte de escalonamento. A suíte foi escrita para falhar quando o lock for removido.

- **Objetivo:** provar a lotação sob rajada, repetidamente, no ambiente real.
- **Arquivos:** `tests/concurrency/seat-limit.test.ts`, `tests/helpers/http.ts`,
  `compose.yaml` (`max_connections=200`, `DATABASE_POOL_MAX`), `package.json`
  (`test:concurrency`, `--test-timeout=300000`).
- **Como é feito:** `CONCURRENCY_ROUNDS` rodadas (padrão **4**); cada rodada cria um evento
  **novo** de lotação 5 e dispara 30 compras pela API que ficam presas num
  `Promise.withResolvers()` e partem juntas.
- **Gate:** `npm run test:concurrency`. Em **cada** rodada:
  - exatamente **5** respostas `202` e exatamente **25** respostas `409`;
  - `assert.deepEqual(result.others, [])` — nenhuma resposta fora de 202/409 é aceitável (um 500 por
    deadlock ou erro de serialização reprova o gate);
  - `SELECT count(*) FROM tickets WHERE event_id = $1` devolve exatamente **5** — nenhum ingresso
    além da lotação foi criado, nem como pendente;
  - vagas ocupadas ≤ 5, `availableSeats` da API igual a 0 e, em até 10 s, o painel mostra
    Confirmados 5, Pendentes 0 e Vagas disponíveis 0;
  - ao final, os ids das rodadas são distintos (`new Set(...).size === ROUNDS`): nenhuma rodada
    reaproveita evento.

## Prova da feature

| Comando | O que cobre |
|---|---|
| `npx tsc --noEmit` | Tipos: a união de `PurchaseResult`, `AppliedEffect` e `TicketStatus` fecha sem `any`. |
| `npm run test:unit` | `tests/unit/domain-tickets.test.ts`, `tests/unit/gateway-simulator.test.ts`, `tests/unit/domain-values.test.ts`. |
| `npm run test:integration` | `tests/integration/evaluator-flow.test.ts`, `tests/integration/cross-channel.test.ts`, `tests/integration/cancellation.test.ts`, `tests/integration/partner-api.test.ts`. |
| `npm run test:concurrency` | `tests/concurrency/seat-limit.test.ts` (R07, 4 rodadas). |
| `./scripts/gates.sh` | Roda os quatro acima na pilha isolada `catraca-gates`, com o gateway em perfil `fast`, mais o gate de artefatos. |

## Handoff

O que F04 e F05 podem assumir sem ler o código de F03:

1. **Assinatura.**
   `purchaseTicket({ eventId, buyerEmail, cardNumber, channel, participantId? }): Promise<PurchaseResult>`,
   com `channel: 'storefront' | 'partner'` e `participantId` nulo para compra de parceiro.
2. **Contrato do resultado.** `PurchaseResult` é `{ ok: true, ticket }` ou `{ ok: false, reason }`,
   e `reason` só assume dois valores: `'event_not_available'` (inexistente, rascunho ou cancelado —
   404 na API) e `'sold_out'` (sem vaga — 409 na API, `Ingressos esgotados` na vitrine). Não existe
   terceiro motivo; cartão inválido é barrado **antes**, pelo chamador.
3. **O ingresso nasce `pending` já ocupando vaga.** Quem lê vagas disponíveis não precisa saber se o
   pagamento concluiu: `pending` e `confirmed` ocupam, `declined`, `cancelled` e `refunded` não.
4. **A resposta volta sem esperar o gateway.** Quem chama `purchaseTicket` recebe o controle em
   milissegundos; o status definitivo chega depois, por polling (recarregar a página basta).
5. **`price_cents_at_purchase` é imutável.** F04 soma essa coluna para a receita; mudança de preço em
   F02 não reescreve ingresso antigo.
6. **O ingresso é a mesma linha para os dois canais.** `channel` só rotula a origem: painel, check-in
   e cancelamento não precisam distinguir vitrine de API.
