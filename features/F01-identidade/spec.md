# F01 — Identidade e acesso — spec

Contas, sessão e autorização da Catraca. O participante cria a própria conta pela interface,
o organizador vem exclusivamente da seed e o visitante é a ausência de sessão. Esta feature
decide **quem** pode operar **o quê**: é a guarda que F02, F03 e F04 consomem.

## 1. Regras do brief cobertas

| Regra | O que esta feature garante | Onde |
|---|---|---|
| `R13` | Participante recebe 403 e visitante é redirecionado ao login na área de organizador; organizador só alcança os próprios recursos (404 genérico para os de outro). | `requireOrganizer` e `loadOwned` em `src/http/routes/organizer.ts`; `getOwnedEvent` em `src/services/events.ts` |
| `R09` | A página "Meus ingressos" mostra evento, status e código de cada ingresso do participante autenticado — e só os dele. | `GET /my-tickets` em `src/http/routes/web.ts`; `myTicketsPage` em `src/http/views/pages.ts` |

Os critérios `AC-F01-01`, `AC-F01-02`, `AC-F01-04` e `AC-F01-06` do PRD não citam regra do brief:
são o comportamento de cadastro, login/logout, cookie forjado e papel fixo no cadastro.

## 2. Provê (nomes do PRD)

| Capacidade | Forma concreta |
|---|---|
| `sessão autenticada` | `currentUser(request)` em `src/http/session.ts`: resolve o cookie assinado para um `User` do banco, ou `null`. |
| `papel do usuário` | `UserRole = 'organizer' \| 'participant'` em `src/services/users.ts`; visitante = `currentUser` devolvendo `null`. |
| `guarda de organizador` | `requireOrganizer(request, reply)` em `src/http/routes/organizer.ts`: devolve o organizador ou **já respondeu** (302 para `/login?next=…` ou 403 HTML). |
| `propriedade de recurso` | `getOwnedEvent(eventId, organizerId)` em `src/services/events.ts`, embrulhada por `loadOwned` (404 HTML quando `null`). |
| `identidade do comprador da vitrine` | `purchaseTicket({ …, participantId: user.id, buyerEmail: user.email, channel: 'storefront' })` na rota `POST /events/:id/purchases`. |
| `área "Meus ingressos"` | `GET /my-tickets`, servida por `listParticipantTickets(user.id)`. |

## 3. Consome

- `contas da seed` de **F06** — `SEED_ACCOUNTS` em `src/seed/index.ts`: `ana@catraca.test` e
  `bruno@catraca.test` (organizadores) e `carla@catraca.test` (participante), todas com a senha
  de demonstração `catraca-demo-123` (`SEED_PASSWORD`).
- Em tempo de execução, a página "Meus ingressos" chama `listParticipantTickets`, que vive em
  `src/services/purchases.ts` (F03). Ver a divergência registrada na seção 7.

## 4. Modelo de dados

Tabela própria (`src/db/migrations/001_init.sql`):

| Coluna de `users` | Tipo | Por que a restrição existe |
|---|---|---|
| `id` | `text PRIMARY KEY` | Id legível gerado na aplicação (`newUserId()` → `usr_` + 10 caracteres), para o payload da sessão não depender de sequência do banco. |
| `role` | `text NOT NULL CHECK (role IN ('organizer','participant'))` | O papel é um dos dois valores de R13. O `CHECK` impede que um bug ou um `INSERT` manual crie um terceiro papel. |
| `name` | `text NOT NULL` | Exigido no cadastro (`AC-F01-01`) e exibido no cabeçalho. |
| `email` | `text NOT NULL` | Identificador de login. A unicidade **não** é da coluna: é do índice abaixo. |
| `password_hash` | `text NOT NULL` | Guarda `scrypt$<salt-hex>$<key-hex>`; nunca a senha. |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | Auditoria mínima. |

Índice: `CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email))` — e-mail único
independente de caixa, e é esse índice que torna possível o `ON CONFLICT (lower(email))` da seed
idempotente.

Colunas de outras tabelas que carregam identidade (F01 só lê):

| Coluna | Observação |
|---|---|
| `events.organizer_id` | `text NOT NULL REFERENCES users (id)` — único dado de usuário que persiste em evento; é a chave da propriedade de recurso. |
| `tickets.participant_id` | `text REFERENCES users (id)`, **nullable** de propósito: compra pela API de parceiros não tem conta, então não aparece em "Meus ingressos" de ninguém (`AC-F05-07`). |

## 5. Decisões técnicas

### 5.1 Cookie de sessão assinado por HMAC-SHA256, payload `{uid,exp}` em base64url

`encode` (em `src/http/session.ts`) serializa `{ uid, exp }`, codifica em `base64url` e concatena
`.` + `createHmac('sha256', config.sessionSecret).update(body).digest('base64url')`. `decode`
recorta pelo último `.`, compara tamanhos e só então usa `timingSafeEqual` (que lança exceção com
buffers de tamanhos diferentes — por isso a comparação de `length` vem antes) e, por fim, rejeita
`exp * 1000 < Date.now()`. O cookie é `httpOnly`, `sameSite: 'lax'`, `path: '/'` e `maxAge =
config.sessionTtlSeconds` (12 h por padrão).

- **Por quê:** o produto não precisa de tabela de sessões nem de store externo, e qualquer
  alteração no payload invalida a assinatura — o teste `cookie de sessão forjado é ignorado`
  prova isso com um payload válido e assinatura falsa.
- **Alternativa descartada:** sessão em tabela/Redis. Traria um estado a mais para subir, derrubar
  e semear, sem ganho nenhum em um MVP local onde logout é um `clearCookie`.
- **Alternativa descartada:** JWT com biblioteca. Dependência nova para 25 linhas de HMAC, contra
  a regra de estilo do `AGENTS.md`.

### 5.2 O usuário é recarregado do banco a cada requisição

`currentUser` usa o cookie **apenas** para obter `uid` e chama `findUserById(payload.uid)`.
Papel, nome e e-mail vêm sempre da linha de `users`.

- **Por quê:** R13 depende do papel. Se `role` viajasse no cookie, bastaria um cookie antigo (ou
  um segredo vazado) para virar organizador; e uma conta alterada no banco continuaria valendo com
  o papel velho até o cookie expirar.
- **Alternativa descartada:** colocar `role` e `email` no payload e economizar um `SELECT`. O custo
  é um `SELECT` por chave primária por requisição; o risco é autorização a partir de dado do
  cliente, exatamente o que o PRD proíbe ("papel e identidade nunca vêm do cliente").

### 5.3 Senha com scrypt no formato `scrypt$salt$key`

`hashPassword` (em `src/services/passwords.ts`) gera `randomBytes(16)` de salt, deriva 32 bytes com
`scrypt` e devolve `scrypt$<salt-hex>$<key-hex>`. `verifyPassword` exige exatamente 3 partes, o
prefixo `scrypt`, salt não vazio e chave de 32 bytes, e compara com `timingSafeEqual`.

- **Por quê:** `node:crypto` já traz `scrypt` (KDF lenta, com salt por senha); o prefixo no próprio
  valor permite trocar de algoritmo depois sem migração de coluna.
- **Alternativa descartada:** `bcrypt`/`argon2` em dependência nativa — compilação no container e
  uma dependência a mais para um ganho irrelevante na avaliação.
- **Alternativa descartada:** SHA-256 puro — rápido demais, sem salt, inaceitável mesmo em demo.

### 5.4 Índice único em `lower(email)` (e não em `email`)

`findUserByEmail` consulta `WHERE lower(email) = lower($1)` com `email.trim()`.
`signUpParticipant` checa antes e ainda trata o código `23505` (unique violation) do Postgres.

- **Por quê:** `Ana@…` e `ana@…` são a mesma pessoa. A checagem prévia dá mensagem de campo
  (`Ja existe uma conta com esse e-mail.`); o `catch` do `23505` cobre a corrida entre dois
  cadastros simultâneos do mesmo e-mail.
- **Alternativa descartada:** normalizar o e-mail para minúsculas na gravação. Perderia a grafia
  escolhida pela pessoa, e qualquer `INSERT` fora do serviço (seed, correção manual) voltaria a
  permitir duplicata.

### 5.5 Organizador nunca é criado pelo produto

`signUpParticipant` grava `'participant'` literal no `INSERT`; não existe parâmetro de papel em
nenhuma rota. O formulário diz isso em `signupPage` e os organizadores vêm de `SEED_ACCOUNTS`.

- **Por quê:** o brief coloca cadastro de organizador fora de escopo (PRD, seção 5). Sem campo de
  papel não há escalonamento de privilégio possível pela interface (`AC-F01-06`).
- **Alternativa descartada:** aceitar `role` no formulário e filtrar no servidor. Um campo que
  existe é um campo que alguém esquece de filtrar.

### 5.6 404 genérico, e não 403, para recurso de outro organizador

`getOwnedEvent` filtra `WHERE id = $1 AND organizer_id = $2`; `loadOwned` devolve 404 com a
mensagem `Nenhum evento seu corresponde a esse endereço.` O 403 é usado **apenas** para o papel
errado (participante na área de organizador), onde nenhum dado de evento é consultado.

- **Por quê:** "existe mas não é seu" é vazamento de existência: permitiria varrer ids e descobrir
  os eventos dos concorrentes. O invariante 7 do `AGENTS.md` exige propriedade no `WHERE`, não
  filtro depois da leitura.
- **Alternativa descartada:** carregar por id e comparar `organizerId` em memória com 403. Mesma
  consulta, mais chance de o dado já renderizado escapar na página de erro.

### 5.7 Decisões menores, registradas

- `safeNext` (em `src/http/routes/web.ts`) só aceita `next` que comece com `/` e não com `//`:
  o `next` do login não pode virar redirecionamento para fora do produto.
- O erro de login é sempre `E-mail ou senha inválidos.` (HTTP 401), sem dizer qual dos dois falhou.
- `GET /my-tickets` redireciona organizador para `/organizer` em vez de mostrar uma lista vazia;
  `GET /login` e `GET /signup` redirecionam quem já tem sessão.
- `findUserById`/`findUserByEmail` aceitam um `Queryable` opcional (padrão `pool`), então a mesma
  função serve dentro e fora de transação.

## 6. Arquivos

| Caminho | Papel |
|---|---|
| `src/http/session.ts` | Assina, lê e limpa o cookie; `currentUser` resolve o usuário do banco. |
| `src/services/users.ts` | `findUserById`, `findUserByEmail`, `signUpParticipant`, `authenticate`. |
| `src/services/passwords.ts` | `hashPassword` e `verifyPassword` (scrypt + `timingSafeEqual`). |
| `src/http/routes/web.ts` | Rotas `GET/POST /signup`, `GET/POST /login`, `POST /logout`, `GET /my-tickets` (o arquivo também abriga vitrine de F02 e compra de F03). |
| `src/http/routes/organizer.ts` | `requireOrganizer` e `loadOwned` (as rotas de gestão são de F02). |
| `src/http/views/pages.ts` | `signupPage`, `loginPage`, `myTicketsPage`, `messagePage`. |
| `src/db/migrations/001_init.sql` | Tabela `users` e índice `users_email_lower_key`. |
| `src/seed/index.ts` | `SEED_ACCOUNTS` e a inserção idempotente das três contas. |
| `src/domain/ids.ts` | `newUserId()`. |
| `tests/integration/access-control.test.ts` | Prova de R13, cadastro, login, logout e cookie forjado. |

## 7. Riscos, armadilhas e divergências

| Risco / armadilha | Como está tratado |
|---|---|
| `timingSafeEqual` lança com buffers de tamanhos diferentes, derrubando a requisição. | `decode` compara `signature.length !== expected.length` antes de chamar. |
| Papel vindo do cliente. | O cookie carrega só `uid` e `exp`; `role` sempre do banco (5.2). |
| Vazar existência de recurso alheio. | Propriedade no `WHERE` + 404 genérico (5.6), com asserções explícitas de não-vazamento (nome, local, preço e código) em `access-control.test.ts`. |
| Reexecutar a seed invalidar sessões. | `ON CONFLICT (lower(email)) DO NOTHING` preserva `id` e `password_hash`, então cookies e `organizer_id` continuam válidos (`AC-F06-03`/`XF-09`). |
| Compra pela API aparecer em "Meus ingressos". | `tickets.participant_id` fica `NULL` no canal `partner`, e a consulta filtra `WHERE t.participant_id = $1`. |
| `next` do login virar open redirect. | `safeNext` recusa qualquer valor que não seja caminho interno. |
| Enumeração de conta por tempo de resposta: `authenticate` retorna antes de derivar o hash quando o e-mail não existe. | Aceito. Rate limit e proteções de produção estão fora de escopo (PRD, seção 5); a mensagem de erro já é genérica. |
| `POST /logout` e os formulários não têm token CSRF. | Aceito e declarado fora de escopo no PRD (ambiente local de avaliação). |
| Cookie sem a flag `secure`. | Aceito: o harness serve HTTP em `localhost`; `httpOnly` e `sameSite=lax` continuam valendo. |
| Nenhum teste unitário cobre `sign`/`decode` nem `hashPassword`/`verifyPassword`. | A prova é indireta, por integração (`cookie de sessão forjado é ignorado`, `senha errada não autentica`, `logout encerra a sessão`). Registrado como lacuna conhecida. |
| **Divergência com o PRD:** `getOwnedEvent` é declarada como capacidade de F01, mas vive em `src/services/events.ts`, arquivo de F02. | Mantido: a assinatura do handoff é a do PRD; a divergência é de localização, não de comportamento. |
| **Divergência com o PRD:** "Meus ingressos" (F01) depende de `listParticipantTickets` em `src/services/purchases.ts` (F03), aresta que o grafo não declara. | Registrado. Em Wave 1 a página existe; os ingressos só aparecem quando F03 entra. |
