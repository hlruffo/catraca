# Spec — F06: Harness e integração

Prover execução reproduzível em clone limpo por Compose, seed idempotente e gates automatizados que exercitam regras isoladas e as interações entre as outras cinco features.

## Componentes

- `scripts/up.sh`: constrói e inicia Postgres, gateway padrão, migration+seed, API e worker; aguarda healthcheck.
- `scripts/down.sh`: remove serviços e, opcionalmente, volume com `--volumes`.
- `scripts/seed.sh`: migration e seed dentro do serviço Compose, sem expor banco no host.
- `scripts/gates.sh`: verifica artefatos, typecheck, unitários, integração e concorrência numa pilha isolada com gateway rápido.
- Seed mantém dois organizadores, participante e chave de parceiro de demonstração.

## Invariantes

Sem segredos reais. O gateway padrão permanece `default`. A suíte de testes e o perfil `fast` não alteram regras de decisão. A pilha de gates é removida mesmo em falha.

## Limite da entrega externa

Commits e branches locais não provam PRs no GitHub. README e `docs/wave-paralela.md` documentam o estado local e a ausência de PRs publicados; nenhuma URL é inventada.
