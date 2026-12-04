# Plano de implementação — Catraca

## 1. Objetivo

Construir o MVP da Catraca a partir do brief, com:

- produto web para visitante, participante e organizador;
- API de parceiros com contrato fixo;
- gateway de pagamento simulado e processamento assíncrono;
- controle transacional de lotação sob compras simultâneas;
- cancelamento consistente com respostas tardias do gateway;
- PRD, specs, planos, contratos e avaliações independentes por feature;
- harness Docker reproduzível em clone limpo;
- pelo menos uma wave implementada em paralelo por branches e PRs reais.

A regra de aceite é o fluxo completo do avaliador na `main`, não o sucesso isolado de uma feature.

---

## 2. Decisões técnicas propostas

### Stack

- Node.js LTS + TypeScript.
- Fastify para a API HTTP.
- PostgreSQL para persistência e transações.
- Worker Node separado para respostas do gateway de pagamento.
- Frontend web simples servido pelo próprio projeto, sem foco visual.
- Vitest para testes unitários e de integração.
- Playwright ou testes HTTP automatizados somente onde o fluxo depender realmente da interface.
- Docker Compose como interface única de execução.

### Modelo de processamento

A compra cria o ticket e ocupa a vaga dentro de uma transação. O gateway é acionado depois, em background.

Estados de ticket:

```text
pending -> confirmed
pending -> declined
pending -> cancelled
confirmed -> refunded
confirmed -> checkedIn=true
```

Transições proibidas:

```text
cancelled -> confirmed
cancelled -> declined
refunded -> confirmed
```

### Controle de lotação

Usar PostgreSQL com transação e bloqueio da linha do evento:

1. `SELECT ... FOR UPDATE` no evento;
2. verificar `pending + confirmed`;
3. se não houver vaga, retornar `sold_out`;
4. capturar o preço vigente;
5. criar o ticket `pending`;
6. confirmar a transação;
7. enfileirar o processamento do pagamento.

O worker nunca deve reservar a vaga. A vaga já está ocupada desde a criação do ticket.

### Cancelamento

O cancelamento deve:

1. bloquear o evento;
2. rejeitar se já estiver cancelado;
3. marcar o evento como cancelado de forma irreversível;
4. converter tickets `pending` em `cancelled`;
5. converter tickets `confirmed` em `refunded`;
6. impedir novas compras, edição, publicação e check-in normal;
7. fazer o worker ignorar respostas posteriores para tickets já cancelados ou estornados.

O processamento pode ser síncrono dentro da transação, pois o requisito permite até 10 segundos. O worker de pagamento continuará separado.

---

## 3. Estrutura inicial do repositório

```text
.
├── README.md
├── AGENTS.md
├── CLAUDE.md                 # apenas se a ferramenta escolhida exigir
├── compose.yaml
├── .env.example
├── package.json
├── project-state.json
├── apps/
│   ├── api/
│   ├── web/
│   └── worker/
├── gateway/
├── db/
│   ├── migrations/
│   └── seed/
├── scripts/
│   ├── up.sh
│   ├── down.sh
│   ├── gates.sh
│   └── seed.sh
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── api/
│   └── acceptance/
├── prd/
│   └── PRD.md
└── features/
    ├── F01-identidade/
    │   ├── spec.md
    │   ├── plan.md
    │   ├── contract.md
    │   └── evaluations/
    ├── F02-eventos/
    ├── F03-compras-pagamento/
    ├── F04-checkin-painel/
    ├── F05-api-parceiros/
    └── F06-harness-integracao/
```

---

## 4. Etapa 0 — Preparação e rastreabilidade

### Objetivo

Criar o repositório público e estabelecer as regras de trabalho dos agentes antes da implementação.

### Tarefas

- Criar o repositório público no GitHub.
- Criar a branch `main` e branches por feature.
- Criar `AGENTS.md` na raiz.
- Definir os comandos oficiais:
  - subir;
  - derrubar;
  - seed;
  - gates;
  - fluxo de aceitação.
- Criar `project-state.json` inicial.
- Definir convenções de commits, PRs e relatórios.
- Criar `.env.example` sem credenciais reais.
- Definir que todas as senhas e a chave de parceiro são valores de demonstração da seed.

### Gate

O clone inicial deve conter `AGENTS.md`, `README.md`, `compose.yaml`, scripts vazios executáveis e o estado inicial sem alegar features concluídas.

---

## 5. Etapa 1 — PRD e grafo de dependências

### Objetivo

Transformar o brief em uma especificação rastreável antes de delegar código.

### Features

- **F01 — Identidade e acesso**
  - participante: cadastro, login, logout e meus ingressos;
  - organizador: contas vindas da seed;
  - autorização por papel e propriedade.

- **F02 — Eventos e gestão**
  - criação, edição, publicação, cancelamento;
  - vitrine;
  - página de gestão;
  - isolamento entre organizadores.

- **F03 — Compras e pagamento**
  - compra pela vitrine;
  - criação pendente;
  - gateway assíncrono;
  - confirmação, recusa, lotação e preço histórico.

- **F04 — Check-in e painel**
  - check-in;
  - mensagens R10;
  - contadores e receita;
  - estornos.

- **F05 — API de parceiros**
  - listagem de eventos;
  - compra;
  - consulta de ticket;
  - autenticação `X-Api-Key`.

- **F06 — Harness, seed e avaliação**
  - Compose;
  - seed idempotente;
  - gates;
  - testes de concorrência;
  - fluxo completo de aceite.

### Grafo

```text
F01 ──────┬────> F02 ──────┬────> F03 ──────┬────> F04
          │                │                └────> F05
          └────────────────┴────────────────────> F06
```

### Waves

```text
Wave 0: F06 inicial + PRD + modelo de domínio
Wave 1: F01 e F02 em paralelo
Wave 2: F03
Wave 3: F04 e F05 em paralelo
Wave 4: integração, avaliações e fluxo final
```

A Wave 1 será a wave paralela principal, com branches e PRs separados para F01 e F02.

### Critérios cross-feature obrigatórios

O PRD deverá conter critérios que comprovem, no mínimo:

- F01 autoriza operações de F02 e F04;
- F02 fornece eventos consumidos por F03 e F05;
- F03 fornece tickets usados por F04 e pelos endpoints F05;
- F02 cancelando um evento altera o comportamento de F03, F04 e F05;
- F05 usa exatamente o mesmo domínio de compra, lotação, painel e cancelamento da vitrine;
- F06 executa o fluxo integrado sobre todas as features.

### Gate

Verificar mecanicamente que R01 até R13 aparecem no PRD e que cada dependência possui pelo menos um critério cross-feature.

---

## 6. Etapa 2 — Harness e infraestrutura mínima

### Tarefas

- Criar Compose com:
  - `db` PostgreSQL;
  - `api`;
  - `worker`;
  - `gateway` simulado;
  - `web`, se separado.
- Criar healthchecks e ordem de inicialização.
- Implementar `scripts/up.sh`:
  - subir containers;
  - aguardar healthchecks;
  - aplicar migrations;
  - executar seed idempotente.
- Implementar `scripts/down.sh` para parar tudo iniciado pelo projeto.
- Implementar `scripts/gates.sh`:
  - lint;
  - typecheck;
  - testes unitários;
  - integração;
  - API;
  - concorrência;
  - build.
- Criar seed com:
  - dois organizadores;
  - um participante;
  - chave de parceiro;
  - dados documentados no README.
- Criar teste que executa a seed duas vezes.

### Gate

Em um diretório limpo:

```bash
./scripts/up.sh
./scripts/gates.sh
./scripts/down.sh
```

A sequência deve funcionar sem passos manuais e o `down` não deve deixar containers ou portas do projeto ativos.

---

## 7. Etapa 3 — Domínio e persistência

### Entidades

- `User`
- `Event`
- `Ticket`
- `PartnerApiKey`
- `PaymentAttempt` ou `PaymentJob`

### Campos essenciais

#### Event

```text
id
organizer_id
name
starts_at
venue
capacity
price_cents
status: draft | published | cancelled
created_at
updated_at
```

#### Ticket

```text
id
code
buyer_email
participant_id nullable
source: storefront | partner
Event_id
status: pending | confirmed | declined | cancelled | refunded
price_cents_at_purchase
checked_in
created_at
updated_at
```

### Restrições

- capacidade inteira maior ou igual a 1;
- preço maior que zero;
- data futura na criação e edição;
- código de ticket único;
- evento cancelado não editável;
- status de ticket validado por transições explícitas.

### Testes

- criação e edição de evento;
- regras de data, capacidade e preço;
- preço histórico;
- transições válidas e inválidas;
- cancelamento idempotente ou rejeitado conforme contrato.

---

## 8. Etapa 4 — Wave 1 em paralelo

### F01 — Identidade e acesso

Implementar em branch própria e worktree separado:

- cadastro de participante;
- login/logout;
- sessão segura;
- área de participante;
- área de organizador;
- autorização por papel e organizador proprietário;
- proteção contra acesso direto a evento de outro organizador.

### F02 — Eventos e gestão

Implementar em branch própria e worktree separado:

- CRUD de eventos;
- publicação;
- vitrine pública;
- página de gestão;
- cancelamento;
- regras de edição e lotação;
- endpoints ou serviços consumíveis por F03, F04 e F05.

### Regras da wave

- Cada agente recebe apenas seu contrato e os contratos das dependências já estabilizadas.
- Nenhum agente pode alterar o contrato de outra feature sem registrar mudança.
- Cada branch deve ter testes próprios.
- Abrir PRs reais contra `main`.
- Registrar os links dos PRs no README.
- Não fazer squash antes de registrar os commits necessários para provar a wave.

### Gate

Ambos os PRs precisam estar mergeados e os commits precisam comprovar desenvolvimento separado e sobreposto.

---

## 9. Etapa 5 — F03: compras e gateway de pagamento

### Gateway simulado

Implementar serviço sem chave real, com comportamento por final do cartão:

| Final | Resultado | Latência padrão |
|---|---|---:|
| `0001` | aprovado | 2–5 s |
| `0002` | recusado | 2–5 s |
| `0003` | aprovado | 30–40 s |
| `0004` | recusado | 30–40 s |
| outros | recusado | 2–5 s |

### Compra

1. Validar corpo e cartão com 16 dígitos.
2. Bloquear evento no banco.
3. Validar evento publicado, não cancelado e com vaga.
4. Criar ticket pendente com preço atual.
5. Responder `202` imediatamente.
6. Criar tarefa de pagamento.
7. Worker consulta o gateway.
8. Worker atualiza o ticket somente se a transição ainda for válida.

### Concorrência

Criar teste que:

- cria evento com lotação 5;
- dispara 30 compras simultâneas;
- verifica exatamente 5 respostas `202`;
- verifica exatamente 25 respostas `409`;
- repete o teste em outro evento;
- confirma que nunca houve mais de 5 tickets ocupando vagas.

### Gate

O teste deve passar repetidamente, não apenas em uma execução.

---

## 10. Etapa 6 — F04: check-in e painel

### Check-in

Implementar as mensagens na ordem exata de R10:

- `Ingresso inválido para este evento`;
- `Evento cancelado`;
- `Ingresso não confirmado`;
- `Ingresso já utilizado`;
- `Entrada liberada`.

O check-in deve ser uma operação autorizada do organizador proprietário.

### Painel

Calcular:

- confirmados;
- pendentes;
- check-ins;
- vagas disponíveis;
- receita por `price_cents_at_purchase`;
- estornados.

### Gate

Criar teste de integração que compara todos os números do painel com os tickets reais, incluindo tickets originados pela API de parceiros.

---

## 11. Etapa 7 — F05: API de parceiros

Implementar exatamente:

```text
GET  /api/partner/events
POST /api/partner/events/:eventId/purchases
GET  /api/partner/tickets/:ticketId
```

### Regras

- exigir `X-Api-Key`;
- chave ausente ou inválida: `401 {"error":"unauthorized"}`;
- corpo inválido: `422 {"error":"invalid_request"}`;
- evento indisponível: `404 {"error":"event_not_available"}`;
- sem vaga: `409 {"error":"sold_out"}`;
- ticket inexistente: `404 {"error":"ticket_not_found"}`.

A API deve usar exatamente o mesmo serviço de domínio da vitrine.

### Gate

Testar todas as rotas com:

- chave válida;
- chave ausente;
- chave inválida;
- evento publicado;
- rascunho;
- cancelado;
- ticket válido;
- ticket inexistente;
- cartão inválido;
- lotação esgotada.

---

## 12. Etapa 8 — Avaliação independente por feature

Para cada feature:

1. congelar o commit avaliado;
2. criar uma nova sessão/agente sem contexto do implementador;
3. entregar apenas:
   - contrato;
   - README operacional;
   - commit avaliado;
   - comandos de verificação;
4. executar os testes do contrato;
5. registrar evidências reais;
6. salvar relatório em `features/Fxx-*/evaluations/`;
7. nunca editar o relatório depois do commit que o criou;
8. se houver reprovação, corrigir em novo commit;
9. gerar nova avaliação para o commit corrigido.

Cada relatório deve conter:

```text
feature
data
commit avaliado
ferramenta
modelo
ambiente
item do contrato
veredito
comando/evidência
observação
```

O arquivo `project-state.json` deve apontar para o relatório mais recente de cada feature.

---

## 13. Etapa 9 — Integração final na main

Executar o fluxo completo do avaliador, em clone limpo:

1. subir e seed;
2. rascunho fora da vitrine;
3. data passada rejeitada;
4. publicação;
5. compra pela vitrine;
6. compra pendente pela API;
7. sold out;
8. recusa liberando vaga;
9. alteração de preço e capacidade;
10. check-in em todas as situações;
11. isolamento entre organizadores;
12. cancelamento com ticket confirmado e pendente;
13. resposta tardia não alterando status;
14. painel e receita;
15. duas rodadas de concorrência 30 contra lotação 5;
16. erros da API de parceiros;
17. gates e down;
18. subida novamente.

Gerar um relatório final de integração, sem substituir os relatórios individuais.

---

## 14. Etapa 10 — README e publicação

O README final deve conter:

- visão geral;
- pré-requisitos;
- comandos de subir, derrubar, seed e gates;
- endereços web e API;
- credenciais de demonstração;
- chave de parceiro;
- stack e justificativas;
- estratégia de concorrência;
- processamento assíncrono;
- mapa de artefatos;
- links dos PRs da wave paralela;
- estado das features;
- instruções do fluxo completo;
- limitações e fora de escopo.

Antes do push:

```bash
git diff --check
git status --short
./scripts/gates.sh
```

Verificar que não há:

- chaves reais;
- dumps locais;
- `node_modules`;
- bancos locais;
- relatórios alterados retroativamente;
- arquivos de sessão dos agentes;
- credenciais fora do `.env.example` de demonstração.

Depois do push, verificar:

- branch `main` remota;
- PRs visíveis;
- tags, se usadas;
- URLs dos PRs;
- SHA remoto;
- estrutura dos artefatos.

---

## 15. Estado inicial sugerido

```json
{
  "project": "catraca",
  "branch": "main",
  "status": "planning",
  "features": {
    "F01": {"status": "planned", "latestEvaluation": null},
    "F02": {"status": "planned", "latestEvaluation": null},
    "F03": {"status": "planned", "latestEvaluation": null},
    "F04": {"status": "planned", "latestEvaluation": null},
    "F05": {"status": "planned", "latestEvaluation": null},
    "F06": {"status": "planned", "latestEvaluation": null}
  },
  "waves": {
    "wave-0": "planned",
    "wave-1": "planned",
    "wave-2": "planned",
    "wave-3": "planned",
    "wave-4": "planned"
  },
  "integration": {
    "lastRun": null,
    "status": "not-run"
  }
}
```

## 16. Critério de conclusão

O desafio só deve ser considerado concluído quando todos os itens abaixo forem verdadeiros:

- produto funcionando em clone limpo;
- seed idempotente;
- `up`, `down` e `gates` funcionando;
- todos os critérios R01–R13 cobertos;
- exatamente 5 respostas `202` e 25 `409` nos testes de concorrência;
- cancelamento protegido contra resposta tardia;
- receita histórica correta;
- API de parceiros compatível com o contrato;
- PRD, specs, planos e contratos completos;
- avaliações independentes aprovando todas as features;
- `project-state.json` coerente com os relatórios;
- wave paralela comprovada por PRs reais;
- fluxo completo final executado na `main`;
- README apontando para todos os artefatos;
- repositório público sem segredos ou artefatos locais.
