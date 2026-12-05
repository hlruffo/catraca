# Contrato — F04: Check-in e painel

## Pré-requisitos

Ambiente Docker em execução via `./scripts/up.sh`; credenciais no README. Os testes completos estão em `./scripts/gates.sh`.

## Itens verificáveis

| ID | Verificação | Esperado |
|---|---|---|
| C-F04-01 | Submeter código inexistente ou código de outro evento. | `Ingresso inválido para este evento` (R10). |
| C-F04-02 | Submeter código de evento cancelado, pendente ou recusado. | Precedência e texto exato do brief (R10). |
| C-F04-03 | Fazer check-in válido duas vezes. | Primeira resposta `Entrada liberada`; segunda `Ingresso já utilizado`; status continua confirmado (R10). |
| C-F04-04 | Comparar métricas antes/depois de venda, recusa, check-in e cancelamento. | Confirmados, pendentes, check-ins, disponíveis, receita histórica e estornados correspondem aos tickets (R12). |
| C-F04-05 | Fazer check-in e painel com tickets vitrine/API e evento cancelado. | Ambos canais contam; cancelamento zera disponíveis e confirmações, registra estornos (R11, R12). |
| C-F04-06 | Organizador não proprietário, participante ou visitante acessa gestão/check-in. | Sem dado/ação; 404 para recurso alheio, 403 para participante ou redirecionamento para visitante (R13). |
| C-F04-07 | Executar `tests/integration/evaluator-flow.test.ts` e `cross-channel.test.ts` na pilha Compose. | Verificações de check-in, painel e compras por ambos os canais passam. |

## Mapeamento PRD

| Critério | Itens |
|---|---|
| AC-F04-01 | C-F04-01 |
| AC-F04-02 | C-F04-02 |
| AC-F04-03 | C-F04-03 |
| AC-F04-04 | C-F04-01, C-F04-02, C-F04-03 |
| AC-F04-05 | C-F04-04 |
| AC-F04-06 | C-F04-05 |
| AC-F04-07 | C-F04-06 |
| XF-03, XF-05, XF-07, XF-12 | C-F04-04, C-F04-05, C-F04-06 |

