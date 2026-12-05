# Contrato — F06: Harness e integração

## Pré-requisitos

Clone limpo com Docker Compose v2+ e Node.js LTS. Sem ferramentas runtime adicionais no host.

## Itens verificáveis

| ID | Verificação | Esperado |
|---|---|---|
| C-F06-01 | Executar `./scripts/up.sh`. | Serviços saudáveis, produto responde em `http://localhost:3000`, seed disponível sem etapa manual. |
| C-F06-02 | Executar `./scripts/seed.sh` duas vezes. | Saídas sem erro; mesmas contas e chave, sem duplicação. |
| C-F06-03 | No serviço `tests` do Compose padrão, executar `npm run typecheck`, `npm run test:unit`, `npm run test:integration` e `npm run test:concurrency`. | Typecheck e suítes de produto passam também com as latências do gateway padrão. O comando global `./scripts/gates.sh` continua sendo o gate final de entrega após congelar relatórios e estado. |
| C-F06-04 | Executar `./scripts/down.sh`, verificar health e containers; subir novamente. | Nada do projeto segue rodando, porta deixa de responder e nova subida funciona. |
| C-F06-05 | Examinar compose e valores públicos. | Perfil `default` no produto; gateway simulado sem segredo real; `fast` apenas em `compose.test.yaml`. |
| C-F06-06 | Exercitar fluxo de compra/cancelamento com canais combinados e conferir banco. | Vagas nunca excedem capacidade; evento cancelado sem pending/confirmed; PAN ausente. |

## Mapeamento PRD

| Critério | Itens |
|---|---|
| AC-F06-01, AC-F06-02, AC-F06-03, AC-F06-04, AC-F06-05, AC-F06-06, AC-F06-07 | C-F06-01 a C-F06-06 |
| XF-09 a XF-13 | C-F06-01, C-F06-02, C-F06-03, C-F06-06 |

## Testes

`tests/integration/seed-harness.test.ts`, `evaluator-flow.test.ts`, `tests/concurrency/seat-limit.test.ts` e scripts em `scripts/`.
