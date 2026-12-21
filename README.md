# Catraca

MVP de venda de ingressos para eventos pequenos, construído a partir do brief da fundadora e das regras R01–R13 em [`prd/PRD.md`](prd/PRD.md). Stack: Node.js 22 + TypeScript, Fastify e PostgreSQL 16 via Docker Compose. O gateway é simulado.

## Como rodar

Pré-requisitos no host: Docker com Compose v2+ e Node.js LTS.

```bash
./scripts/up.sh       # build, banco, migration, seed, API, gateway e worker
./scripts/seed.sh     # migration + seed idempotente, opcional após subir
./scripts/gates.sh    # artefatos, typecheck, unitários, integração e concorrência
./scripts/down.sh     # derruba a pilha do produto
./scripts/down.sh --volumes  # derruba e apaga o volume do Postgres
```

`./scripts/up.sh` é suficiente em clone limpo. A seed roda dentro do Compose; `npm run seed` direto no host pressupõe um Postgres acessível em `localhost:5432`.

## Endereços

- Produto: <http://localhost:3000>
- Vitrine: <http://localhost:3000/>
- Área do organizador: <http://localhost:3000/organizer>
- API de parceiros: <http://localhost:3000/api/partner/events>
- Health: <http://localhost:3000/health>

## Credenciais

Valores exclusivamente demonstrativos, configuráveis por variáveis de ambiente:

| Papel | E-mail | Senha |
|---|---|---|
| Organizador A | `ana@catraca.test` | `catraca-demo-123` |
| Organizador B | `bruno@catraca.test` | `catraca-demo-123` |
| Participante | `carla@catraca.test` | `catraca-demo-123` |

Chave da API: `catraca_demo_partner_key`, no cabeçalho `X-Api-Key`. Não há chave real nem integração com adquirente.

## API de parceiros

Todas as três rotas exigem `X-Api-Key`; erros de autenticação são `401 {"error":"unauthorized"}`.

```text
GET  /api/partner/events
POST /api/partner/events/{eventId}/purchases
GET  /api/partner/tickets/{ticketId}
```

Compra recebe `{"buyerEmail":"ana@example.com","cardNumber":"4000000000000001"}` e retorna `202` com `ticketId`, `code` e `status: "pending"`. A validação e a ordem de erro seguem [`F05 contract`](features/F05-api-parceiros/contract.md).

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| Brief transformado em regras, features, dependências, waves e critérios | [`prd/PRD.md`](prd/PRD.md) |
| Spec, plano, contrato e avaliação de cada feature | [`features/`](features/) |
| Estado e avaliação mais recente por feature | [`project-state.json`](project-state.json) |
| Registro de branches/commits/PRs da wave | [`docs/wave-paralela.md`](docs/wave-paralela.md) |
| Fluxo integrado do avaliador | [`docs/fluxo-avaliador.md`](docs/fluxo-avaliador.md) |
| Instruções para agentes e invariantes | [`AGENTS.md`](AGENTS.md) |
| Plano de implementação original | [`PLAN.md`](PLAN.md) |
| Gate mecânico de artefatos | [`gates/check-artifacts.mjs`](gates/check-artifacts.mjs) |

## Decisões

- PostgreSQL com `SELECT ... FOR UPDATE` na linha do evento serializa compras. Compra, edição, publicação, cancelamento, check-in e worker mantêm a ordem de locks `events` → `tickets`.
- Vitrine e parceiro compartilham `purchaseTicket()`. O ingresso pendente e o job de pagamento são gravados na mesma transação.
- Worker chama o gateway fora de transação. Respostas só alteram ticket ainda `pending`; `declined`, `cancelled` e `refunded` são terminais.
- Preço de compra é congelado em `price_cents_at_purchase`; receita não acompanha edições futuras do evento.
- O perfil padrão respeita as latências do brief. `fast` é restrito ao Compose isolado dos gates e altera apenas latência.
- Seed idempotente cria dois organizadores, um participante e a chave demonstrativa.

## Estado dos PRs

A Wave 1 corrigida foi implementada em branches independentes, a partir do mesmo parent `076ef76`, e integrada por PRs separados:

- [PR #4 — F01 identidade em branch paralela](https://github.com/hlruffo/catraca/pull/4) — branch `wave/f01-identidade-paralela`, commit `36d1761`;
- [PR #5 — F02 eventos em branch paralela](https://github.com/hlruffo/catraca/pull/5) — branch `wave/f02-eventos-paralela`, commit `6d02d2d`.

Os PRs #4 e #5 não compartilham commits entre si: ambos partem de `076ef76` e cada um traz um commit próprio. Os PRs históricos #1 e #2 permanecem no GitHub, mas não são usados como prova da wave paralela porque o PR #2 incorporava o commit `fac28c1` do PR #1. A rastreabilidade completa e a justificativa estão em [`docs/wave-paralela.md`](docs/wave-paralela.md).
