# Fluxo do avaliador na main

O fluxo automatizado está implementado em `tests/integration/evaluator-flow.test.ts` (passos 2–14), complementado por `access-control.test.ts`, `cancellation.test.ts`, `cross-channel.test.ts`, `partner-api.test.ts`, `seed-harness.test.ts` e `tests/concurrency/seat-limit.test.ts`.

## Execução

`./scripts/gates.sh` constrói e usa uma pilha Docker isolada, roda typecheck, unitários, integração e concorrência e limpa a pilha no encerramento. O ambiente padrão segue as latências de 2–5s e 30–40s do brief; o override de gates acelera apenas o tempo de resposta.

## Registro desta execução

Resultado pendente até a conclusão da correção e da execução final dos gates. A execução inicial da suíte de integração contra o perfil padrão expôs um timeout de 12 segundos para o cartão final `0004`, cuja latência especificada é 30–40 segundos. O timeout do fluxo foi ajustado para 45 segundos. A execução dos gates será registrada abaixo depois de terminar.
