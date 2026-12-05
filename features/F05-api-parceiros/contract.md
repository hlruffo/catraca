# Contrato — F05: API de parceiros

## Pré-requisitos

`./scripts/up.sh`; API em `http://localhost:3000`; `KEY=catraca_demo_partner_key`. Não é necessário login de participante.

## Itens verificáveis

| ID | Verificação | Esperado |
|---|---|---|
| C-F05-01 | Fazer GET de eventos com chave. | Array de eventos publicados e não cancelados, somente campos `id,name,startsAt,priceCents,availableSeats` (R02, R05). |
| C-F05-02 | Chamar as três rotas sem chave e com chave errada. | Todas `401 {"error":"unauthorized"}`. |
| C-F05-03 | POST válido em evento publicado. | `202` com apenas `ticketId,code,status`; `status=pending`, resposta não aguarda gateway (R06). |
| C-F05-04 | POST com campos inválidos, evento indisponível ou lotação esgotada, isoladamente. | Erros na ordem e formato fixos: 422 `invalid_request`, 404 `event_not_available`, 409 `sold_out` (R02, R07). |
| C-F05-05 | GET válido e inválido em `/tickets/{id}`. | Cinco campos definidos no brief ou 404 `ticket_not_found`; atende ingresso dos dois canais (R09). |
| C-F05-06 | Comprar via API, ver painel/check-in/cancelamento e conferir `Meus ingressos`. | Conta para lotação/operação e não fica vinculada a participante (R12). |
| C-F05-07 | Executar `tests/integration/partner-api.test.ts` e `cross-channel.test.ts` na pilha Compose. | Suítes específicas da API e integração de canal passam; o gate global está registrado separadamente. |

## Mapeamento PRD

| Critério | Itens |
|---|---|
| AC-F05-01, AC-F05-02 | C-F05-01 |
| AC-F05-03 | C-F05-03 |
| AC-F05-04 | C-F05-02 |
| AC-F05-05 | C-F05-04 |
| AC-F05-06 | C-F05-05 |
| AC-F05-07, AC-F05-08 | C-F05-06 |
| XF-06, XF-08, XF-13 | C-F05-01, C-F05-03, C-F05-06 |

## Testes

`tests/integration/partner-api.test.ts`, `cross-channel.test.ts`, `tests/concurrency/seat-limit.test.ts`.
