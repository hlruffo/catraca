# Spec — F04: Check-in e painel

Materializa as operações do organizador no dia do evento: validação serializada de código e agregados consultados do banco. O check-in não altera o status do ingresso.

## Regras

- R10: avaliar nesta ordem: ingresso inexistente/de outro evento; evento cancelado; ingresso não confirmado; já utilizado; liberar entrada. As mensagens são constantes em `src/domain/tickets.ts`.
- R12: contar confirmados (incluindo usados), pendentes, confirmados com check-in, vagas disponíveis, receita confirmada usando `price_cents_at_purchase` e estornados.
- R13: autorizar pelo organizador dono antes de retornar dado ou operar.

## Decisões

- `checkInTicket` usa transação e lock `events` → `tickets`; código de outro evento é tratado como inválido antes do estado do evento.
- O check-in muda apenas `checked_in`/`checked_in_at` quando aprovado.
- O painel agrega todos os canais de venda com as mesmas definições; estornados não entram em receita.
- Sem cache: o painel reflete estado após recarregar.

## Dependências

Consome propriedade de F01, estado/vagas do evento de F02 e ingressos/preço congelado de F03. Provê resultado de check-in e métricas para F06.

## Arquivos e cobertura

`src/services/checkin.ts`, `src/services/dashboard.ts`, `src/domain/tickets.ts`, `src/http/routes/organizer.ts`, `src/http/views/pages.ts`; testes em `tests/unit/domain-tickets.test.ts`, `tests/integration/evaluator-flow.test.ts` e `cross-channel.test.ts`.
