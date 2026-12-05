# PRD — Catraca

Produto de venda de ingressos para eventos pequenos (shows em bar, workshops, meetups),
construído em modo agente a partir do brief da fundadora.

- **Fonte da verdade do comportamento:** o brief, com as regras **R01 a R13**.
- **Fonte da verdade da entrega:** o *Fluxo do avaliador* rodado na `main`.
- **Artefatos por feature:** `features/Fxx-*/spec.md`, `plan.md`, `contract.md`, `evaluations/`.
- **Estado do projeto:** [`project-state.json`](../project-state.json).

Este PRD divide o brief em **6 features**, declara o que cada uma **provê** e **consome**,
traz o **grafo de dependências** e as **waves**, e define dois tipos de critério:

| Prefixo | Significado |
|---|---|
| `AC-Fxx-nn` | Critério de aceite **da feature** `Fxx`. |
| `XF-nn` | Critério **cross-feature**: prova que o que uma feature provê chega e funciona na que consome. |

Cada critério cita as regras do brief que ele comprova. Cada regra de **R01 a R13** é citada em
pelo menos um critério. Cada `AC-*` e cada `XF-*` é mapeado para pelo menos um item verificável
no contrato de uma feature (verificado mecanicamente por `node gates/check-artifacts.mjs`).

---

## 1. Features

### F01 — Identidade e acesso

Contas, sessão e autorização. Participante cria a própria conta; organizador vem da seed;
visitante não tem conta. É a feature que diz **quem** pode operar **o quê**.

**Provê**
- `sessão autenticada` — cookie de sessão assinado (HMAC) resolvido para um usuário do banco a cada requisição; papel e identidade nunca vêm do cliente.
- `papel do usuário` — `organizer` | `participant` (visitante = ausência de sessão).
- `guarda de organizador` — `requireOrganizer`: visitante vai ao login, participante recebe 403 sem dado algum.
- `propriedade de recurso` — `getOwnedEvent(eventId, organizerId)`: resolve o evento **apenas** se for do organizador autenticado; caso contrário, nada.
- `identidade do comprador da vitrine` — `participantId` + e-mail usados na compra.
- `área "Meus ingressos"` — a página que lista os ingressos do participante autenticado.

**Consome**
- `contas da seed` de **F06** (dois organizadores e um participante).

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F01-01` | Participante cria a própria conta pela interface com nome, e-mail e senha, e sai autenticado; e-mail repetido e senha com menos de 8 caracteres são rejeitados. | — |
| `AC-F01-02` | Login e logout funcionam para as três contas da seed; senha errada não autentica; após o logout a sessão não vale mais. | — |
| `AC-F01-03` | **R13**: participante e visitante não acessam a área de organizador — participante recebe 403 e visitante é redirecionado ao login, sem ver dado de evento algum. | R13 |
| `AC-F01-04` | Cookie de sessão forjado ou com assinatura inválida é ignorado: a requisição é tratada como visitante. | R13 |
| `AC-F01-05` | **R09**: em "Meus ingressos" o participante autenticado vê, de cada ingresso que comprou, o evento, o status e o código — e só os ingressos dele. | R09 |
| `AC-F01-06` | Organizador não se cadastra pelo produto: o formulário de cadastro sempre cria um participante. | — |

---

### F02 — Eventos e gestão

Ciclo de vida do evento (rascunho → publicado → cancelado), vitrine pública e página de gestão
com endereço próprio. É a feature que define **o que está à venda** e **com qual lotação e preço**.

**Provê**
- `evento` — nome, início, local, lotação, preço, status, com as validações de R01.
- `catálogo à venda` — `listEventsOnSale()`: somente publicados e não cancelados (uma única consulta serve à vitrine e à API de parceiros).
- `lock do evento` — `SELECT ... FOR UPDATE` na linha do evento: o ponto de serialização usado por toda operação que mexe em vagas ou status.
- `cancelamento transacional` — marca o evento como cancelado e converte os ingressos na mesma transação.
- `vagas disponíveis` — `availableSeats` derivado de lotação − vagas ocupadas, zero em evento cancelado.
- `página de gestão` — `/organizer/events/{id}`, endereço próprio por evento.

**Consome**
- `sessão autenticada`, `guarda de organizador` e `propriedade de recurso` de **F01**.
- `vagas ocupadas` de **F03** (para R03 e para `availableSeats`).

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F02-01` | **R01**: criar evento exige nome, início, local, lotação inteira ≥ 1 e preço > 0; lotação 0, lotação fracionária e preço zero/negativo são rejeitados. | R01 |
| `AC-F02-02` | **R01**: data de início no passado (ou igual ao agora) é rejeitada **ao criar e ao editar**. | R01 |
| `AC-F02-03` | **R02**: todo evento nasce como rascunho e rascunho não aparece na vitrine. | R02 |
| `AC-F02-04` | **R02**: publicar faz o evento aparecer na vitrine com o preço e as vagas corretos; cancelado sai da vitrine. | R02 |
| `AC-F02-05` | **R04**: cada evento tem uma página de gestão com endereço próprio onde o organizador edita, publica, cancela, faz check-in e vê o painel. | R04 |
| `AC-F02-06` | **R03**: reduzir a lotação abaixo das vagas ocupadas é rejeitado; aumentar é aceito. | R03 |
| `AC-F02-07` | **R13**: a lista da área de organizador mostra só os eventos do próprio organizador, e abrir o endereço de gestão de um evento de outro organizador não exibe nome, números nem ingressos. | R13 |
| `AC-F02-08` | **R04**: a página de gestão reúne painel, edição, publicação, cancelamento e check-in do evento. | R04 |
| `AC-F02-09` | **R11**: o organizador cancela um evento publicado; o cancelamento é irreversível — o evento sai da vitrine, não vende, não pode ser editado nem republicado. | R11 |

---

### F03 — Compras e pagamento assíncrono

A compra de um ingresso e o ciclo do gateway. É a feature que garante **lotação sob concorrência**
e a **resposta sem esperar o gateway**.

**Provê**
- `purchaseTicket(...)` — serviço único de compra, usado **igualmente** pela vitrine e pela API de parceiros.
- `ingresso` — código único, status, `checkedIn` e `price_cents_at_purchase` (preço congelado na compra).
- `vagas ocupadas` — contagem de pendentes + confirmados (R05).
- `fila de pagamento` — `payment_jobs`, criada na mesma transação da compra (nenhum pendente sem job, nenhum job sem ingresso).
- `worker de pagamento` — processo separado: reserva o job, chama o gateway fora de transação, aplica o resultado só se o ingresso ainda estiver `pending`.
- `gateway simulado` — serviço separado que decide pelo final do cartão, com as latências do brief.

**Consome**
- `evento`, `catálogo à venda`, `lock do evento` e `cancelamento transacional` de **F02**.
- `identidade do comprador da vitrine` de **F01**.

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F03-01` | **R06**: a compra é de um ingresso, nasce **pendente** e a resposta volta **sem esperar o gateway** (a vitrine redireciona na hora; a API responde 202 `pending`). | R06 |
| `AC-F03-02` | **R05**: ingresso pendente **já ocupa vaga**; vagas disponíveis = lotação − (pendentes + confirmados); em evento cancelado, zero. | R05 |
| `AC-F03-03` | **R08**: com o cartão final `0001` o ingresso fica **confirmado** em até 5 s; com o final `0002` fica **recusado** e a vaga é liberada. | R08 |
| `AC-F03-04` | **R08**: o cartão final `0003` confirma e o final `0004` recusa depois de 30–40 s no modo padrão; qualquer outro final recusa. | R08 |
| `AC-F03-05` | **R07**: sem vaga disponível a compra é recusada — a vitrine exibe **Ingressos esgotados** e a API responde 409 `sold_out`. | R07 |
| `AC-F03-06` | **R07**: em duas rodadas, cada uma em um evento novo de lotação 5, 30 compras simultâneas resultam em exatamente 5 respostas 202 e 25 respostas 409, e nunca é criado ingresso além da lotação. | R07 |
| `AC-F03-07` | **R09**: cada ingresso tem um código único de 8 caracteres, usado no check-in. | R09 |
| `AC-F03-08` | Cartão fora de 16 dígitos é rejeitado **antes de criar o ingresso**, nos dois canais; o número completo do cartão nunca é persistido (só token mascarado). | R06 |

---

### F04 — Check-in e painel

A operação do evento no dia: validar código e ler os números. É a feature que materializa a
**ordem exata** das mensagens e as **definições de contagem** do painel.

**Provê**
- `check-in` — avalia um código no contexto de um evento e devolve a mensagem exata de R10, marcando `checked_in` só no caso liberado.
- `painel do evento` — confirmados, pendentes, check-ins, vagas disponíveis, receita e estornados.
- `receita histórica` — soma de `price_cents_at_purchase` dos confirmados.

**Consome**
- `guarda de organizador` e `propriedade de recurso` de **F01**.
- `evento`, `status do evento` e `vagas disponíveis` de **F02**.
- `ingresso`, `status do ingresso` e `preço congelado na compra` de **F03**.

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F04-01` | **R10**, situação 1: código inexistente, ou código de ingresso de outro evento, resulta em `Ingresso inválido para este evento` — antes de qualquer outra situação. | R10 |
| `AC-F04-02` | **R10**, situações 2 e 3: em evento cancelado a mensagem é `Evento cancelado` (ou aparece no lugar do campo); ingresso não confirmado resulta em `Ingresso não confirmado`. | R10 |
| `AC-F04-03` | **R10**, situações 4 e 5: o primeiro check-in de um confirmado resulta em `Entrada liberada`; o segundo, em `Ingresso já utilizado`. | R10 |
| `AC-F04-04` | **R10**: as cinco mensagens são exatamente as do brief, com acentuação, e a ordem de avaliação é a da lista. | R10 |
| `AC-F04-05` | **R12** / **R03**: o painel mostra Confirmados (inclusive os com check-in), Pendentes, Check-ins, Vagas disponíveis, Receita (preço vigente de cada compra) e Estornados — e todos os números batem com o estado dos ingressos. | R12, R03 |
| `AC-F04-06` | **R11**: depois do cancelamento, o painel mostra Confirmados 0, Pendentes 0, Vagas disponíveis 0 e Estornados igual ao número de ingressos que estavam confirmados. | R11 |
| `AC-F04-07` | **R13**: só o organizador proprietário faz check-in e vê o painel do evento. | R13 |

---

### F05 — API de parceiros

Contrato **fixo** de três rotas, exercitado pelo avaliador na linha de comando.

**Provê**
- `GET /api/partner/events` — eventos à venda com `id`, `name`, `startsAt`, `priceCents`, `availableSeats`.
- `POST /api/partner/events/{eventId}/purchases` — compra de um ingresso, 202 `pending`.
- `GET /api/partner/tickets/{ticketId}` — consulta de ingresso de **qualquer** canal de venda.
- `autenticação por chave` — `X-Api-Key` obrigatório nas três rotas.

**Consome**
- `catálogo à venda` e `vagas disponíveis` de **F02**.
- `purchaseTicket(...)` e `ingresso` de **F03**.
- `chave de parceiro da seed` de **F06**.

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F05-01` | **R02**: a listagem traz somente eventos publicados e não cancelados; rascunho e cancelado não aparecem. | R02 |
| `AC-F05-02` | **R05**: `availableSeats` da listagem é exatamente as vagas disponíveis, e os campos da resposta são exatamente os cinco do contrato. | R05 |
| `AC-F05-03` | **R06**: a compra responde **202** com `ticketId`, `code` e `status: "pending"`, sem esperar o gateway. | R06 |
| `AC-F05-04` | Sem o cabeçalho `X-Api-Key`, ou com chave inválida, as três rotas respondem **401** com `{"error":"unauthorized"}` — a chave é verificada antes de qualquer validação de corpo. | — |
| `AC-F05-05` | **R07**: os erros da compra seguem a ordem do contrato — corpo inválido **422** `invalid_request`, evento inexistente/rascunho/cancelado **404** `event_not_available`, falta de vaga **409** `sold_out`. | R07, R02 |
| `AC-F05-06` | A consulta devolve exatamente `ticketId`, `code`, `eventId`, `status` e `checkedIn`; ingresso inexistente responde **404** `ticket_not_found`. | R09 |
| `AC-F05-07` | Compras pela API não ficam vinculadas a conta de participante e não aparecem em "Meus ingressos" de ninguém. | — |
| `AC-F05-08` | **R12**: compras pela API valem para lotação, painel, check-in e cancelamento exatamente como as da vitrine. | R12, R05 |

---

### F06 — Harness, seed e fluxo do avaliador

O ambiente que não depende de ninguém, e a prova de que as features funcionam **juntas**.

**Provê**
- `subida em um comando` — `./scripts/up.sh` a partir de um clone limpo, com seed carregada.
- `derrubada em um comando` — `./scripts/down.sh`, que verifica que nada do projeto sobrou.
- `gates em um comando` — `./scripts/gates.sh`: artefatos, typecheck, unitários, integração e concorrência.
- `contas da seed` — dois organizadores e um participante, idempotente.
- `chave de parceiro da seed` — chave de demonstração documentada no README.
- `modo padrão simulado` — gateway simulado com as latências do brief, sem nenhuma chave real.
- `fluxo do avaliador automatizado` — suíte que espelha os passos 2 a 16 do fluxo público.

**Consome**
- Todas as features: **F01**, **F02**, **F03**, **F04** e **F05** — é onde elas se encontram.

**Critérios de aceite**

| ID | Critério | Regras |
|---|---|---|
| `AC-F06-01` | Em um clone limpo, `./scripts/up.sh` deixa o produto acessível com a seed carregada, sem nenhum outro passo. | — |
| `AC-F06-02` | `./scripts/down.sh` encerra tudo que a subida iniciou: nenhum container do projeto roda e nenhuma porta do produto responde; subir de novo funciona, inclusive a seed. | — |
| `AC-F06-03` | A seed cria dois organizadores e um participante, pode rodar de novo sem erro e sem duplicar contas, e as credenciais continuam válidas depois da reexecução. | — |
| `AC-F06-04` | `./scripts/gates.sh` passa na `main` e roda testes automatizados (unitários, integração e concorrência). | — |
| `AC-F06-05` | O modo padrão usa o gateway simulado com as latências do brief e sobe e vende **sem nenhuma chave real** de pagamento. | — |
| `AC-F06-06` | O `AGENTS.md` da raiz traz os comandos de subir, derrubar e gates e o mapa dos artefatos; o `CLAUDE.md`, se existir, aponta para ele. | — |
| `AC-F06-07` | Invariantes globais valem no banco inteiro: nenhum evento com vagas ocupadas acima da lotação (**R07**), nenhum ingresso de evento cancelado pendente ou confirmado (**R11**), nenhum número de cartão persistido. | R07, R11 |

---

## 2. Grafo de dependências

```text
                   ┌──────────────────────────────────────────┐
                   │                  F06                     │
                   │  harness, seed, gates, fluxo integrado   │
                   └──▲────────▲────────▲────────▲────────▲───┘
                      │        │        │        │        │
          ┌───────────┘        │        │        │        └───────────┐
          │                    │        │        │                    │
        F01 ───────────────► F02 ───────────► F03 ─────────────────► F04
      identidade            eventos          compras              check-in
      e acesso              e gestão         e pagamento          e painel
          │                    │                 │
          │                    └──────────► F05 ◄┘
          └──────────────────────────────  API de parceiros
                               (F01 não alimenta F05: a API usa chave, não sessão)
```

Arestas (`consumidor` depende de `provedor`):

```text
F01 -> F02
F01 -> F03
F01 -> F04
F02 -> F03
F02 -> F04
F02 -> F05
F03 -> F04
F03 -> F05
F01 -> F06
F02 -> F06
F03 -> F06
F04 -> F06
F05 -> F06
```

### Critérios cross-feature (um por aresta)

| ID | Aresta | Critério | Regras |
|---|---|---|---|
| `XF-01` | `F01 -> F02` | A guarda e a propriedade de **F01** governam **F02**: autenticado como organizador B, a lista de eventos não traz o evento de A e `GET /organizer/events/{id-de-A}` responde 404 sem nome, números ou ingressos; como participante da seed, a mesma URL responde 403; deslogado, redireciona para o login. | R13 |
| `XF-02` | `F01 -> F03` | A identidade de **F01** chega à compra de **F03**: o ingresso criado pela vitrine fica com o `participantId` do comprador e aparece em "Meus ingressos" dele com evento, status e código; sem sessão, a compra não cria ingresso e redireciona ao login. | R06, R09 |
| `XF-03` | `F01 -> F04` | A guarda de **F01** governa **F04**: o organizador B não consegue fazer check-in nem ler o painel de um evento de A (404 sem dados), e participante/visitante não alcançam a operação. | R13 |
| `XF-04` | `F02 -> F03` | O evento de **F02** governa a compra de **F03**: rascunho e cancelado não vendem; a lotação de **F02** limita as compras de **F03**; mudar o preço em **F02** passa a valer só para as compras **posteriores** de **F03**, e o ingresso antigo mantém o preço pago. | R02, R03, R07 |
| `XF-05` | `F02 -> F04` | O status e a lotação de **F02** mudam o comportamento de **F04**: depois do cancelamento o check-in responde `Evento cancelado` (ou a mensagem substitui o campo) e o painel mostra Vagas disponíveis 0 e os confirmados como estornados. | R11, R12, R05 |
| `XF-06` | `F02 -> F05` | O catálogo de **F02** é exatamente o que **F05** lista: publicar faz o evento aparecer em `GET /api/partner/events`; rascunho e cancelado não aparecem, e `availableSeats` acompanha a lotação de **F02**. | R02, R05 |
| `XF-07` | `F03 -> F04` | Os ingressos de **F03** alimentam **F04**: um pendente resulta em `Ingresso não confirmado` no check-in e conta em Pendentes; ao confirmar, o mesmo código resulta em `Entrada liberada`, Confirmados sobe, Check-ins sobe e a Receita usa o preço congelado na compra. | R08, R10, R12 |
| `XF-08` | `F03 -> F05` | **F05** usa o mesmo serviço de compra de **F03**: a compra pela API nasce pendente e ocupa vaga, a recusa libera a vaga, e `GET /api/partner/tickets/{id}` devolve o status de ingressos **dos dois canais**, incluindo `checkedIn`. | R06, R08, R05 |
| `XF-09` | `F01 -> F06` | As contas que **F06** semeia são exatamente as que **F01** autentica: os dois organizadores e o participante da seed logam, e continuam logando depois de rodar a seed de novo e depois de derrubar e subir. | R13 |
| `XF-10` | `F02 -> F06` | O fluxo integrado de **F06** exercita **F02** na `main`: criar rascunho, rejeitar data passada, publicar, editar lotação e preço e cancelar, cada passo com o efeito visível na vitrine e na listagem da API. | R01, R02, R03, R04, R11 |
| `XF-11` | `F03 -> F06` | **F06** prova a concorrência de **F03** no ambiente real: em rodadas repetidas, 30 compras simultâneas em evento novo de lotação 5 dão exatamente 5 × 202 e 25 × 409, e o banco nunca tem vagas ocupadas acima da lotação. | R07, R05 |
| `XF-12` | `F04 -> F06` | **F06** confere cada número do painel de **F04** contra o estado real dos ingressos, incluindo os vendidos pela API, antes e depois do check-in e do cancelamento. | R12, R10 |
| `XF-13` | `F05 -> F06` | **F06** exercita o contrato fixo de **F05** como o avaliador faz: as três rotas sem chave e com chave errada dão 401, a compra com cartão de 3 dígitos dá 422, o ticket inexistente dá 404, e as compras pela API aparecem no painel e no check-in de **F04**. | R07, R12 |

---

## 3. Waves

| Wave | Features | Modo | Por quê |
|---|---|---|---|
| **Wave 0** | Fundação de **F06** (Compose, Dockerfile, scripts, migrations, domínio puro) + este PRD | sequencial | Nada compila nem roda sem ambiente e sem o vocabulário do domínio. |
| **Wave 1** | **F01** + **F02** | **paralela** (duas branches, duas worktrees, dois PRs) | Têm fronteira limpa: F01 mexe em sessão/usuários, F02 em eventos/vitrine/gestão. O contrato entre elas (`guarda de organizador`, `propriedade de recurso`) é declarado antes da wave. |
| **Wave 2** | **F03** | sequencial | Precisa do `lock do evento` de F02 estabilizado; é o coração de R07 e não se divide sem risco. |
| **Wave 3** | **F04** + **F05** | **paralela** | Ambas consomem F02 e F03 e não se tocam: F04 é interface de organizador, F05 é API pública. |
| **Wave 4** | Fechamento de **F06** | sequencial | Avaliações independentes, estado do projeto e o fluxo do avaliador completo rodado na `main`. |

**Wave paralela exigida pelo brief:** a Wave 1 (`F01` + `F02`), com duas ou mais features em
branches separadas ao mesmo tempo. O registro das branches, dos commits e o estado da abertura
dos PRs está em [`docs/wave-paralela.md`](../docs/wave-paralela.md).

### Regra de ouro do handoff

Nenhuma feature de uma wave paralela lê o código da outra: ela lê o **contrato** da outra.
O que a wave 1 combinou antes de começar:

- **F01 → F02:** `requireOrganizer(request, reply)` devolve o organizador autenticado ou já
  respondeu (login/403); `getOwnedEvent(eventId, organizerId)` devolve o evento **ou `null`**, e
  `null` significa "responda 404 genérico", nunca "existe mas não é seu".
- **F02 → F01:** F02 não altera sessão nem usuários; o único dado de usuário que persiste em
  evento é `organizer_id`.

---

## 4. Decisões que atravessam features

| Decisão | Onde vive | Por quê |
|---|---|---|
| **Um único `purchaseTicket`** para vitrine e API | `src/services/purchases.ts` (F03) | O brief exige que a compra pela API valha "exatamente como" a da vitrine. Dois caminhos de compra seriam duas regras de lotação. |
| **Lotação por lock pessimista** (`SELECT ... FOR UPDATE` no evento) | F02 provê, F03/F05 consomem | Serializa as compras do **mesmo** evento; a contagem lida dentro da transação não envelhece entre a leitura e o `INSERT`. |
| **Ordem de lock única: `events` → `tickets`** | compra, edição, cancelamento, check-in e worker | Toda transação que toca vagas pega os locks na mesma ordem: sem ciclo, sem deadlock. |
| **Preço congelado no ingresso** (`price_cents_at_purchase`) | F03 provê, F04 consome | R03 + R12: mudança de preço vale só para compras posteriores, e a receita é histórica. |
| **Status terminais** (`declined`, `cancelled`, `refunded`) | `src/domain/tickets.ts` | R11: a resposta tardia do gateway só é aplicada se o ingresso ainda estiver `pending`. |
| **Fila `payment_jobs` na mesma transação da compra** | F03 | Nenhum ingresso pendente sem job e nenhum job sem ingresso, mesmo com queda de processo. |
| **Gateway em processo separado** | F03 | Força o produto a tratar o pagamento como externo e lento: nenhuma transação de banco fica aberta durante a espera de 2–40 s. |

---

## 5. Fora de escopo

Do brief, e não implementado:

- Deploy e qualquer ambiente além do local.
- Gateway de pagamento real, e-mail e notificações.
- App mobile e qualidade visual — nenhum critério deste PRD avalia design.
- Cadastro de organizador pelo produto (as contas vêm da seed).
- Mais de um ingresso por compra, mapa de assentos, cancelamento ou transferência de ingresso pelo participante.
- Atualização em tempo real: recarregar a página para ver o status novo basta.
- Fuso horário: o produto usa um fuso fixo configurável (`America/Sao_Paulo`); o fluxo do avaliador só usa datas com pelo menos um dia de folga.

Decisões próprias de escopo, registradas para não virarem expectativa:

- **Sem reembolso parcial ou financeiro de verdade:** "estornado" é um status de ingresso, não uma transação.
- **Sem paginação, busca ou filtro** na vitrine, na área de organizador ou na API de parceiros.
- **Sem rate limit, CSRF token ou cabeçalhos de segurança de produção:** o produto roda em ambiente local de avaliação.
- **Sem recuperação de senha, verificação de e-mail ou edição de perfil.**
- **Sem retry configurável do gateway pelo organizador:** o worker tenta 3 vezes e, esgotado, trata como recusa para não prender a vaga em um pendente eterno.
