# Plano — F05: API de parceiros

Wave 3, em paralelo com F04 (as duas consomem F02 e F03 e não se tocam: F04 é interface de
organizador, F05 é API pública). O plano abaixo é a ordem em que a feature foi efetivamente
construída — cada etapa termina em um efeito observável, não em "código escrito".

## Etapas

### 1. Ler o contrato das vizinhas, não o código

**Objetivo:** fixar o que F02 e F03 entregam antes de escrever a primeira rota — `listEventsOnSale()`
com `availableSeats`, `purchaseTicket()` com `PurchaseResult` discriminado e `getTicketById()`.

- Arquivos tocados: nenhum (leitura de `prd/PRD.md` e dos contratos de F02/F03).
- **Gate:** as três assinaturas necessárias já existem e são exportadas —
  `grep -n "export async function listEventsOnSale\|export async function purchaseTicket\|export async function getTicketById" src/services/*.ts`.

### 2. Chave de parceiro no banco e na configuração

**Objetivo:** ter de onde ler a chave sem depender de ordem de inicialização.

- Arquivos: `src/db/migrations/001_init.sql` (tabela `partner_api_keys`), `src/config.ts`
  (`partnerApiKey`), `src/seed/index.ts` (`ON CONFLICT (api_key) DO UPDATE`).
- **Gate:** `./scripts/seed.sh` imprime `chave de parceiro garantida: catraca_demo_partner_key`
  e a reexecução não duplica a linha.

### 3. Autenticação antes de tudo

**Objetivo:** `401 unauthorized` nas três rotas sem chave, com chave vazia ou desconhecida —
inclusive quando o corpo é lixo.

- Arquivos: `src/http/routes/partner.ts` (hook `onRequest` + `isKnownKey`).
- **Gate:** `curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json'
  -d '{ isso nao e json' "$API/api/partner/events/evt_x/purchases"` devolve `401`.

### 4. Listagem com os cinco campos

**Objetivo:** `GET /api/partner/events` espelhando o catálogo de F02, com `startsAt` em
ISO-8601 com offset e `priceCents` inteiro.

- Arquivos: `src/http/routes/partner.ts`, `src/domain/datetime.ts` (`toOffsetIso`).
- **Gate:** `curl -s -H "X-Api-Key: $KEY" "$API/api/partner/events" | head -20` devolve array com
  exatamente `id`, `name`, `startsAt`, `priceCents`, `availableSeats`; rascunho e cancelado ausentes.

### 5. Compra reaproveitando `purchaseTicket`

**Objetivo:** `202 pending` sem esperar o gateway, com `participantId: null` e `channel: 'partner'`.

- Arquivos: `src/http/routes/partner.ts`, `src/domain/cards.ts` (`isValidEmail`, `isValidCardNumber`).
- **Gate:** a compra responde em menos de um segundo com `status: "pending"`, e
  `SELECT participant_id, channel FROM tickets WHERE id = '<ticketId>'` devolve `NULL | partner`.

### 6. Ordem dos erros: 422 antes de 404 antes de 409

**Objetivo:** validar o corpo no handler antes de qualquer consulta ao banco, e mapear
`PurchaseResult` para `404`/`409`.

- Arquivos: `src/http/routes/partner.ts`.
- **Gate:** compra com `cardNumber: "123"` em `evt_naoexiste` responde `422` (não 404); em evento
  esgotado responde `422` (não 409).

### 7. Parser tolerante e ordem de registro no servidor

**Objetivo:** JSON malformado chegar ao handler como `undefined` e virar `422`, e o
`setErrorHandler`/`setNotFoundHandler` valerem para o plugin de parceiros.

- Arquivos: `src/http/server.ts` (`removeContentTypeParser('application/json')`,
  `addContentTypeParser('application/json')`, catch-all `*`, registro das rotas no fim).
- **Gate:** corpo `{"buyerEmail": ` responde `422 invalid_request`; rota inexistente sob `/api/`
  responde `{"error":"not_found"}` em JSON, não HTML.

### 8. Consulta de ingresso dos dois canais

**Objetivo:** `GET /api/partner/tickets/{id}` com os cinco campos e `404 ticket_not_found`.

- Arquivos: `src/http/routes/partner.ts`, `src/services/purchases.ts` (`getTicketById`).
- **Gate:** o id de um ingresso comprado **na vitrine** responde `200` com o `eventId` correto;
  `tkt_naoexiste0000` responde `404 ticket_not_found`.

### 9. Prova cruzada com F03 e F04

**Objetivo:** provar `XF-08` e `AC-F05-08` — a venda do parceiro ocupa vaga, a recusa libera,
o painel conta e o check-in funciona com o `code` devolvido pela API.

- Arquivos: `tests/integration/cross-channel.test.ts`, `tests/integration/partner-api.test.ts`,
  `tests/helpers/http.ts`.
- **Gate:** `npm run test:integration` com `# fail 0` nas suítes `API de parceiros — *` e
  `cross-channel — *`.

### 10. Rajada de R07 pela API

**Objetivo:** a rota de compra é o alvo do teste de concorrência; 30 requisições simultâneas em
evento novo de lotação 5, em rodadas repetidas.

- Arquivos: `tests/concurrency/seat-limit.test.ts`.
- **Gate:** `npm run test:concurrency` — exatamente `202=5 409=25 outros=[]` por rodada e
  `SELECT count(*) FROM tickets WHERE event_id = '<id>'` igual a 5.

---

## Prova da feature

```bash
npx tsc --noEmit                 # tipos estritos, inclusive o PurchaseResult discriminado
npm run test:unit                # domínio: isValidCardNumber, isValidEmail, toOffsetIso, availableSeats
npm run test:integration         # as três rotas contra o produto no ar
npm run test:concurrency         # R07 pela própria rota de compra da API
node gates/check-artifacts.mjs   # spec, plano, contrato e critérios de F05 presentes e mapeados
./scripts/up.sh                  # ambiente do avaliador, com a chave de demonstração carregada
./scripts/down.sh                # derruba e confere que nada sobrou
./scripts/gates.sh               # roda os cinco gates na ordem oficial
```

Arquivos de teste que cobrem F05:

| Arquivo | O que prova |
|---|---|
| `tests/integration/partner-api.test.ts` | `AC-F05-01` a `AC-F05-06`: autenticação, cinco campos por rota, ordem 422 → 404 → 409, `ticket_not_found`, publicar/cancelar refletindo na listagem (`XF-06`). |
| `tests/integration/cross-channel.test.ts` | `AC-F05-08` e `XF-08`: lotação e painel somando os dois canais, check-in de ingresso da API, `checkedIn` na consulta, recusa liberando vaga. |
| `tests/integration/evaluator-flow.test.ts` | Passos 4, 6, 7 e 8 do fluxo do avaliador: `availableSeats 2`, `priceCents 10000`, `202 pending`, `409 sold_out`, vaga reaberta pela recusa. |
| `tests/integration/seed-harness.test.ts` | Chave de parceiro no banco e invariante de PAN não persistido (`************0001`). |
| `tests/concurrency/seat-limit.test.ts` | `AC-F03-06`/`XF-11` disparados pela rota de compra da API. |
| `tests/unit/domain-values.test.ts` | `isValidCardNumber`, `isValidEmail` e `toOffsetIso` isolados, sem banco. |

---

## Handoff

O que um parceiro externo pode assumir do contrato, sem ler o código:

1. **Base e autenticação.** Uma única base (`http://localhost:3000` no ambiente de demonstração) e
   um único cabeçalho: `X-Api-Key`. Sem cookie, sem OAuth, sem expiração de chave. Chave de
   demonstração: `catraca_demo_partner_key`.
2. **Três rotas, nada mais.** `GET /api/partner/events`,
   `POST /api/partner/events/{eventId}/purchases`, `GET /api/partner/tickets/{ticketId}`.
3. **Formato estável.** Cinco campos na listagem, três na resposta da compra, cinco na consulta —
   sempre os mesmos nomes, em camelCase. Dinheiro sempre em centavos inteiros; data sempre
   ISO-8601 com offset.
4. **Erros por código, não por texto.** `401 unauthorized`, `422 invalid_request`,
   `404 event_not_available`, `409 sold_out`, `404 ticket_not_found`, `500 internal_error`. O corpo
   tem exatamente a chave `error`; não há mensagem localizada para o parceiro interpretar.
5. **Ordem garantida.** Chave antes de corpo, corpo antes de evento, evento antes de vaga. Um
   `422` nunca significa "evento esgotado", e um `409` nunca significa "corpo errado".
6. **`202` não é confirmação.** A compra devolve `pending`; o resultado do pagamento chega depois
   (2–5 s para os cartões rápidos, 30–40 s para os lentos, no modo padrão). O parceiro consulta
   `GET /api/partner/tickets/{ticketId}` até o `status` sair de `pending`. Não há webhook.
7. **Vaga reservada pelo pendente.** `availableSeats` já desconta pendentes; uma recusa devolve a
   vaga. Entre a leitura da listagem e o `POST` a vaga pode ter sido tomada — `409 sold_out` é uma
   resposta normal, não um erro de integração.
8. **Status terminais.** `declined`, `cancelled` e `refunded` não voltam atrás. Evento cancelado
   pelo organizador transforma o ingresso do parceiro em `refunded` (se confirmado) ou `cancelled`
   (se pendente), e nenhuma resposta tardia do gateway reverte isso.
9. **O ingresso vendido pela API é um ingresso de verdade.** Conta na lotação, aparece no painel do
   organizador e passa pelo check-in com o `code` de 8 caracteres. Só não pertence a conta alguma:
   não aparece em "Meus ingressos" de nenhum participante.
