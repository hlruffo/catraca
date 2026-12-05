# F01 — Identidade e acesso — plano

Plano em etapas, na ordem em que foi executado. A regra de ordenação é a dependência real:
migração antes de serviço, serviço antes de rota, rota antes de teste de integração.
A feature rodou na Wave 1, em paralelo com F02, lendo o contrato de F02 e não o código dela.

## Etapa 1 — Tabela `users` e unicidade de e-mail

- **Objetivo:** ter onde guardar conta, papel e hash de senha, com e-mail único independente de caixa.
- **Arquivos tocados:** `src/db/migrations/001_init.sql` (tabela `users`, `CHECK` de `role`,
  índice `users_email_lower_key`).
- **Gate:** `npm run migrate` (ou `./scripts/up.sh`) roda duas vezes sem erro — todas as
  instruções são `IF NOT EXISTS` — e `\d users` mostra o índice único em `lower(email)`.

## Etapa 2 — Hash de senha isolado

- **Objetivo:** `hashPassword`/`verifyPassword` no formato `scrypt$<salt-hex>$<key-hex>`, sem
  dependência nova.
- **Arquivos tocados:** `src/services/passwords.ts`.
- **Gate:** `npx tsc --noEmit` limpo e o valor gravado casa com `^scrypt\$[0-9a-f]{32}\$[0-9a-f]{64}$`
  (conferível em `SELECT password_hash FROM users` depois da seed).

## Etapa 3 — Serviço de usuários

- **Objetivo:** `findUserById`, `findUserByEmail`, `signUpParticipant` (papel `participant`
  literal, senha mínima de 8 caracteres, e-mail validado por `isValidEmail`) e `authenticate`.
- **Arquivos tocados:** `src/services/users.ts`, `src/domain/ids.ts` (`newUserId`).
- **Gate:** `npx tsc --noEmit`; `signUpParticipant` devolve `{ ok: false, errors }` para e-mail
  repetido (pré-checagem e `catch` do código `23505`) e nunca aceita papel vindo de fora.

## Etapa 4 — Sessão assinada

- **Objetivo:** `setSession`, `clearSession` e `currentUser` com cookie HMAC-SHA256 de payload
  `{uid,exp}` em base64url, verificação com `timingSafeEqual` e usuário recarregado do banco.
- **Arquivos tocados:** `src/http/session.ts` (e `src/config.ts`, já existente da Wave 0, para
  `sessionSecret`, `sessionCookieName` e `sessionTtlSeconds`).
- **Gate:** com `@fastify/cookie` registrado em `src/http/server.ts`, um cookie com assinatura
  alterada faz `currentUser` devolver `null` — efeito observável no gate da etapa 5
  (`/organizer` redireciona para `/login`).

## Etapa 5 — Rotas de cadastro, login, logout e "Meus ingressos"

- **Objetivo:** `GET/POST /signup` (422 com erros de campo), `GET/POST /login` (401 genérico),
  `POST /logout` e `GET /my-tickets` (visitante vai ao login, organizador vai a `/organizer`).
- **Arquivos tocados:** `src/http/routes/web.ts`, `src/http/views/pages.ts` (`signupPage`,
  `loginPage`, `myTicketsPage`), `src/http/views/layout.ts`.
- **Gate:** `curl -i -X POST localhost:3000/signup -d 'name=X&email=x@y.z&password=123'` →
  422; com senha válida → 302 para `/my-tickets?flash=signed_up` e `Set-Cookie: catraca_session`.

## Etapa 6 — Guarda de organizador e propriedade de recurso

- **Objetivo:** `requireOrganizer(request, reply)` (visitante → 302 `/login?next=…`; participante
  → 403 HTML sem dado de evento) e `loadOwned`, que converte `getOwnedEvent(...) === null` em
  404 genérico.
- **Arquivos tocados:** `src/http/routes/organizer.ts`.
- **Gate:** `GET /organizer` sem cookie responde 302 para `/login`; com a sessão de
  `carla@catraca.test` responde 403; com `ana@catraca.test` responde 200.

## Etapa 7 — Contas da seed

- **Objetivo:** as três contas do PRD existirem de forma idempotente, preservando `id` e hash.
- **Arquivos tocados:** `src/seed/index.ts` (`SEED_ACCOUNTS`, `ON CONFLICT (lower(email)) DO NOTHING`).
- **Gate:** `./scripts/seed.sh` duas vezes seguidas; na segunda o log diz
  `conta já existente, preservada:` para as três e o login continua funcionando.

## Etapa 8 — Identidade do comprador na vitrine

- **Objetivo:** a compra pela vitrine carregar `participantId` e `buyerEmail` da sessão; sem
  sessão, redirecionar ao login sem criar ingresso.
- **Arquivos tocados:** `src/http/routes/web.ts` (`POST /events/:id/purchases`).
- **Gate:** `POST /events/{id}/purchases` sem cookie → 302 para `/login?next=/events/{id}`;
  com sessão de participante → 302 para `/my-tickets?flash=purchased`.
  (Depende de `purchaseTicket` de F03; fechou na Wave 2.)

## Etapa 9 — Teste de integração da feature

- **Objetivo:** provar R13, cadastro, login, logout e cookie forjado contra o produto no ar.
- **Arquivos tocados:** `tests/integration/access-control.test.ts`, `tests/helpers/http.ts`.
- **Gate:** `npm run test:integration` verde com o produto no ar, incluindo as asserções de
  não-vazamento (nome, local, `R$ 77,00` e código do ingresso) na resposta 404 dada ao
  organizador B.

## Prova da feature

| Comando | O que prova |
|---|---|
| `npx tsc --noEmit` (igual a `npm run typecheck`) | TypeScript estrito: `User` sem `password_hash`, `requireOrganizer` devolvendo `User \| null`, `getOwnedEvent` devolvendo `EventWithSeats \| null`. |
| `npm run test:unit` | Domínio puro usado por F01: `isValidEmail` (`tests/unit/domain-values.test.ts`). Sessão e senha não têm teste unitário — lacuna registrada na spec. |
| `npm run test:integration` | `tests/integration/access-control.test.ts` e `tests/integration/evaluator-flow.test.ts` (passos 5 e 11). Exige o produto no ar e `BASE_URL`. |
| `./scripts/gates.sh` | Roda os quatro gates em pilha isolada (`catraca-gates`): artefatos, typecheck, unitários, integração e concorrência. É o único gate que vale para a `main`. |

Arquivos de teste que cobrem F01:

- `tests/integration/access-control.test.ts` — `R13 — isolamento entre organizadores` e
  `identidade — cadastro, login e logout` (cadastro autentica, e-mail repetido 422, senha curta
  422, papel sempre `participant`, senha errada 401, logout invalida, cookie forjado ignorado).
- `tests/integration/evaluator-flow.test.ts` — passo 5 (identidade na compra e "Meus ingressos"
  com evento, status e código) e passo 11 (403 para participante, 302 para visitante).
- `tests/integration/seed-harness.test.ts` — `harness — seed idempotente`: as contas continuam
  autenticando depois da reexecução da seed (`XF-09`).
- `tests/unit/domain-values.test.ts` — validação de e-mail.

## Handoff

O que **F02 pode assumir** de F01, sem ler o código de F01:

- `requireOrganizer(request, reply)` → `Promise<User | null>`. Quando devolve `null`, **a resposta
  já foi enviada** (302 para `/login?next=<url>` no caso de visitante, 403 HTML no caso de
  participante); a rota deve apenas `return reply`. Quando devolve um `User`, `user.role` é
  `'organizer'` e `user.id` serve de `organizer_id`.
- `getOwnedEvent(eventId, organizerId)` → o evento **ou `null`**. `null` significa "responda 404
  genérico", nunca "existe mas não é seu": não há caminho que diferencie evento inexistente de
  evento de outro organizador. `loadOwned` já faz essa conversão nas rotas de gestão.
- O papel e a identidade nunca vêm do cliente: F02 não precisa validar cookie, assinatura nem
  expiração — basta usar o `User` recebido.
- F01 não cria, altera nem apaga eventos. O único dado de usuário que F02 persiste é
  `events.organizer_id`, com `REFERENCES users (id)`.
