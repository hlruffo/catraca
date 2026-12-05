# AGENTS.md — porta de entrada dos agentes

Leia este arquivo inteiro antes de tocar no repositório. Ele vale para qualquer agente
(implementador, avaliador ou corretor) e para qualquer ferramenta.

> Catraca vende ingressos para eventos pequenos. O comportamento do produto é definido pelo
> brief da fundadora, com as regras **R01 a R13**. A entrega só vale se as regras valerem
> **quando as features se encontram** — não isoladamente.

---

## 1. Comandos oficiais

Único pré-requisito na máquina: **Docker** (com Compose v2+) e **Node.js LTS**.
Todo runtime além do Node roda em container.

| O quê | Comando |
|---|---|
| **Subir** tudo (clone limpo, seed carregada, sem nenhum outro passo) | `./scripts/up.sh` |
| **Derrubar** tudo que a subida iniciou | `./scripts/down.sh` |
| **Derrubar** e apagar os dados do Postgres | `./scripts/down.sh --volumes` |
| **Gates** (artefatos, typecheck, unitários, integração, concorrência) | `./scripts/gates.sh` |
| **Seed** avulsa (idempotente) | `./scripts/seed.sh` |

Depois de `./scripts/up.sh`:

- produto (`$WEB`): <http://localhost:3000>
- API de parceiros (`$API`): <http://localhost:3000> → `GET /api/partner/events`
- chave de parceiro (`$KEY`): `catraca_demo_partner_key`
- contas da seed: `ana@catraca.test`, `bruno@catraca.test` (organizadores) e
  `carla@catraca.test` (participante), senha `catraca-demo-123`

Todos esses valores são **de demonstração** e vivem em `.env.example` / `compose.yaml`.
Não existe nenhuma chave real no repositório: o gateway de pagamento é simulado.

**Regra de ouro:** nenhuma mudança entra na `main` sem `./scripts/gates.sh` passando.

---

## 2. Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| PRD (features, provê/consome, grafo, waves, critérios, fora de escopo) | `prd/PRD.md` |
| Spec, plano e contrato de cada feature | `features/F0*/spec.md`, `plan.md`, `contract.md` |
| Relatórios de avaliação independente (imutáveis) | `features/F0*/evaluations/*.md` |
| Estado do projeto (status + relatório mais recente por feature) | `project-state.json` |
| Registro da wave paralela (branches, commits, PRs) | `docs/wave-paralela.md` |
| Relatório do fluxo do avaliador na `main` | `docs/fluxo-avaliador.md` |
| Esta porta de entrada | `AGENTS.md` |
| Como rodar, endereços, credenciais e decisões | `README.md` |
| Plano de implementação original | `PLAN.md` |

### Código

| Camada | Caminho | Responsabilidade |
|---|---|---|
| Domínio puro (sem I/O) | `src/domain/` | Regras testáveis sem banco: validações de R01, vagas de R05, transições de R08/R11, mensagens de R10. |
| Serviços (transações) | `src/services/` | `events`, `purchases`, `payments`, `checkin`, `dashboard`, `users`. É aqui que vivem os locks. |
| HTTP | `src/http/` | `routes/web.ts` (vitrine/participante), `routes/organizer.ts` (gestão), `routes/partner.ts` (contrato fixo), `views/` (HTML). |
| Gateway simulado | `src/gateway/` | Serviço separado; decide pelo final do cartão com as latências do brief. |
| Worker de pagamento | `src/worker/` | Consome `payment_jobs` fora de transação. |
| Banco | `src/db/` | Pool, migrations idempotentes. |
| Seed | `src/seed/` | Dois organizadores, um participante e a chave de parceiro. |
| Entradas de processo | `src/bin/` | `api`, `worker`, `gateway`, `migrate`, `seed`. |
| Testes | `tests/unit`, `tests/integration`, `tests/concurrency` | — |
| Gate de artefatos | `gates/check-artifacts.mjs` | Verifica PRD, contratos, relatórios e estado **mecanicamente**. |

---

## 3. Regras do projeto

### 3.1 Invariantes que nenhum agente pode quebrar

1. **Uma só porta de compra.** Vitrine e API de parceiros chamam o **mesmo**
   `purchaseTicket()` em `src/services/purchases.ts`. Nunca crie um segundo caminho de compra.
2. **Lotação por lock pessimista.** Toda operação que muda vagas ou status começa com
   `SELECT ... FOR UPDATE` na linha do **evento**. É o ponto de serialização de R07.
3. **Ordem de lock única: `events` → `tickets`.** Compra, edição, publicação, cancelamento,
   check-in e worker pegam os locks nessa ordem. Inverter introduz deadlock.
4. **Resposta sem esperar o gateway.** A compra responde na hora; o gateway é chamado pelo
   worker, **fora** de qualquer transação de banco.
5. **Status terminais.** `declined`, `cancelled` e `refunded` são finais. O worker só aplica
   resultado em ingresso ainda `pending` (`canTransition` em `src/domain/tickets.ts`). É isso
   que faz R11 valer para resposta tardia.
6. **Preço congelado na compra.** A receita usa `tickets.price_cents_at_purchase`, nunca
   `events.price_cents`.
7. **Propriedade antes de dado.** Consultas de organizador filtram por `organizer_id` no
   `WHERE`. Quando não é do organizador, responda 404 genérico — nunca 403 com dado, nunca
   "existe mas não é seu".
8. **Nenhum PAN persistido.** Só o token mascarado (`************1234`) em `payment_jobs`.
9. **Modo padrão = tabela do brief.** `GATEWAY_LATENCY_PROFILE=default` é o modo do avaliador.
   O perfil `fast` existe **apenas** em `compose.test.yaml`, para os gates, e muda só latência,
   nunca resultado.
10. **Nenhuma chave real.** Nada de segredo de verdade em commit, nem em exemplo.

### 3.2 Fluxo de trabalho

1. Leia `prd/PRD.md` e o `contract.md` da sua feature. **Não leia o código da feature vizinha
   durante uma wave paralela — leia o contrato dela.**
2. Trabalhe em branch própria (`feat/fNN-slug`); uma wave paralela usa worktrees separadas.
3. Rode `./scripts/gates.sh` antes de abrir o PR.
4. Atualize `project-state.json` quando o status da feature mudar.

### 3.3 Avaliação independente — quem implementou não avalia

- A avaliação roda em **contexto separado** do implementador (outra sessão ou subagente novo,
  de contexto vazio), recebendo **apenas** o `contract.md`, o commit avaliado e os comandos.
- Cada avaliação gera um relatório **novo** em `features/Fxx-*/evaluations/`, com data, commit
  avaliado, ferramenta, modelo, ambiente e veredito **por item do contrato**, com evidência
  (saída de comando, resposta HTTP).
- **Relatório commitado nunca é editado.** `gates/check-artifacts.mjs` falha se um relatório
  aparecer em mais de um commit. Correção gera um relatório novo, não uma edição.
- Item reprovado volta para correção e para uma avaliação nova, até o relatório mais recente
  aprovar tudo.

### 3.4 Estilo

- TypeScript estrito; sem dependência nova sem necessidade real.
- Comentário explica **por que**, não o que. Cite a regra (`R07`) quando o código existe por
  causa dela.
- Mensagem de usuário em português, com a acentuação **exata** do brief — as mensagens de R10
  são comparadas caractere a caractere.
- Teste que prova concorrência roda em **rodadas repetidas**, em eventos novos.

---

## 4. Variáveis de ambiente

Todas têm padrão seguro em `src/config.ts`; `compose.yaml` já define o necessário.
`.env.example` documenta as úteis em desenvolvimento.

| Variável | Padrão | Para quê |
|---|---|---|
| `WEB_PORT` | `3000` | Porta publicada do produto no host. |
| `DATABASE_URL` | `postgres://catraca:catraca@localhost:5432/catraca` | Postgres. |
| `PARTNER_API_KEY` | `catraca_demo_partner_key` | Chave de parceiro de demonstração. |
| `SEED_PASSWORD` | `catraca-demo-123` | Senha das contas da seed. |
| `SESSION_SECRET` | `catraca-demo-session-secret` | Assinatura do cookie de sessão. |
| `APP_TIME_ZONE` | `America/Sao_Paulo` | Fuso de interpretação/formatação das datas. |
| `GATEWAY_LATENCY_PROFILE` | `default` | `default` = tabela do brief. `fast` só nos gates. |
| `CONCURRENCY_ROUNDS` | `4` | Rodadas do teste de rajada de R07. |

---

## 5. Se a sua ferramenta lê outro arquivo

`CLAUDE.md` existe apenas para apontar para **este** arquivo. Qualquer outro arquivo de
ferramenta (`.cursorrules`, `GEMINI.md`, …) deve fazer o mesmo: a fonte única é o `AGENTS.md`.
