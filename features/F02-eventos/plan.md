# Plano — F02: Eventos e gestão

1. Validar nome, data futura, local, lotação e preço no domínio (R01).
2. Implementar operações transacionais de criação, edição, publicação e cancelamento, sempre com lock em `events` antes de `tickets` (R02, R03, R11).
3. Expor catálogo único de eventos à venda e página de gestão própria (R02, R04).
4. Aplicar filtros de propriedade no banco e respostas genéricas para recursos alheios (R13).
5. Exercitar integração com identidade, compras, check-in, painel e API de parceiros nos contratos cross-feature.

## Gate

`tests/integration/evaluator-flow.test.ts`, `access-control.test.ts`, `partner-api.test.ts` e `cross-channel.test.ts`, além de `./scripts/gates.sh`.
