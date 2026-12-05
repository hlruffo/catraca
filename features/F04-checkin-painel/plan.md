# Plano — F04: Check-in e painel

1. Fixar mensagens e precedência em funções puras (R10).
2. Implementar check-in idempotente em transação com locks na ordem oficial.
3. Agregar contagens do banco e receita pelo preço congelado (R12).
4. Conectar operações à página do organizador depois da autorização/propriedade (R13).
5. Cobrir ingresso pendente, confirmado, usado, outro evento, cancelamento e compras de ambos canais.

## Gate

`npm run test:unit`, suítes `evaluator-flow` e `cross-channel`, e `./scripts/gates.sh`.
