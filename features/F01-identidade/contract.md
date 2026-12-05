# Contrato — F01: Identidade e acesso

Acordo entre quem implementou e quem avalia. Cada item é verificável **por comando ou por efeito
observável**. O avaliador não precisa ler o código da feature para preencher o veredito.

- **Feature:** F01 — Identidade e acesso
- **Critérios do PRD cobertos:** `AC-F01-01` … `AC-F01-06`, mais os cross-feature `XF-01` e `XF-02`
- **Regras do brief:** R09, R13

---

## Pré-requisitos de ambiente

1. Clone limpo do repositório, na `main`.
2. Docker com Compose v2+ e Node.js LTS na máquina.
3. Ambiente no ar pelo comando oficial:

```bash
./scripts/up.sh
```

4. Variáveis usadas pelos comandos deste contrato:

```bash
export WEB=http://localhost:3000
export API=http://localhost:3000
export KEY=catraca_demo_partner_key
```

5. Contas da seed (demonstração), senha `catraca-demo-123`:
   organizador A `ana@catraca.test`, organizador B `bruno@catraca.test`,
   participante `carla@catraca.test`.
6. Para os itens de navegação, use um navegador **ou** `curl` com cookie jar:

```bash
# login guardando a sessão em um arquivo de cookies
curl -s -c /tmp/a.txt -o /dev/null -w "%{http_code} %{redirect_url}\n" \
  -X POST "$WEB/login" -d "email=ana@catraca.test&password=catraca-demo-123"
# requisição autenticada
curl -s -b /tmp/a.txt "$WEB/organizer" | head -40
```

---

## Itens verificáveis

### Cadastro e sessão

| Item | O que verificar | Como verificar | Esperado |
|---|---|---|---|
| `C-F01-01` | Participante cria a própria conta com nome, e-mail e senha e já sai autenticado. | `POST $WEB/signup` com `name`, `email` novo e `password` de 8+ caracteres, guardando cookies; em seguida `GET $WEB/my-tickets` com a mesma sessão. | `302` no cadastro e, em `/my-tickets`, `200` com o título **Meus ingressos** (sem redirecionar para o login). |
| `C-F01-02` | E-mail já cadastrado é rejeitado. | Repetir o `POST $WEB/signup` com o mesmo e-mail. | `422` e a página traz mensagem sobre **e-mail** já existente. |
| `C-F01-03` | Senha com menos de 8 caracteres é rejeitada. | `POST $WEB/signup` com `password=1234`. | `422` e mensagem citando **8 caracteres**. |
| `C-F01-04` | Login funciona para as três contas da seed. | `POST $WEB/login` para `ana@`, `bruno@` e `carla@catraca.test` com a senha da seed. | `302` nas três; organizadores redirecionam para `/organizer`, participante para `/my-tickets`. |
| `C-F01-05` | Senha errada não autentica. | `POST $WEB/login` com `email=ana@catraca.test&password=errada`. | `401` e mensagem de credenciais inválidas; nenhum cookie de sessão válido é emitido. |
| `C-F01-06` | Logout encerra a sessão. | `POST $WEB/logout` com a sessão ativa e depois `GET $WEB/organizer` com o mesmo cookie jar. | `302` no logout e, em `/organizer`, `302` para `/login`. |
| `C-F01-07` | Cookie de sessão forjado é ignorado. | `GET $WEB/organizer -H 'cookie: catraca_session=forjado.invalido'`. | `302` para `/login` — a requisição é tratada como visitante, nunca como usuário. |
| `C-F01-08` | Organizador não se cadastra pelo produto. | Criar conta pelo `POST $WEB/signup` e, com ela, `GET $WEB/organizer`. | A conta criada é **participante**: `/organizer` responde `403` com **Acesso restrito**. |

### Autorização (R13)

| Item | O que verificar | Como verificar | Esperado |
|---|---|---|---|
| `C-F01-09` | Participante não acessa a área de organizador. | Logado como `carla@catraca.test`: `GET $WEB/organizer`. | `403` com **Acesso restrito**; nenhum nome ou número de evento no corpo. |
| `C-F01-10` | Visitante não acessa a área de organizador. | Sem cookie: `GET $WEB/organizer` e `GET $WEB/organizer/events/<qualquer-id>`. | `302` para `/login?next=...` nos dois casos; nenhum dado de evento no corpo. |
| `C-F01-11` | A guarda vale também para as rotas de operação. | Sem sessão e como participante: `POST $WEB/organizer/events`, `POST $WEB/organizer/events/<id>/publish`, `POST $WEB/organizer/events/<id>/cancel`, `POST $WEB/organizer/events/<id>/checkin`. | Visitante: `302` para `/login`. Participante: `403`. Nenhum efeito no banco. |
| `C-F01-12` | Propriedade de recurso: o organizador B não lê o evento de A pelo endereço direto. | Como A, criar um evento e copiar o endereço `/organizer/events/{id}`. Logado como B, abrir o mesmo endereço. | `404` com **Evento não encontrado**; o corpo **não** contém o nome do evento, os números do painel nem ingressos. O id presente na própria URL não conta. |

### "Meus ingressos" (R09)

| Item | O que verificar | Como verificar | Esperado |
|---|---|---|---|
| `C-F01-13` | O participante vê evento, status e código de cada ingresso que comprou. | Como participante, comprar na vitrine com `4000000000000001`; depois `GET $WEB/my-tickets`. | `200` com uma linha por ingresso trazendo nome do evento, data, **status** (`pendente` e, após a confirmação, `confirmado`) e **código** de 8 caracteres. |
| `C-F01-14` | "Meus ingressos" mostra só os ingressos do próprio participante. | Criar dois participantes, comprar com cada um, e comparar as duas páginas `/my-tickets`. | Cada página traz apenas o código do seu próprio ingresso; o código do outro participante não aparece. |
| `C-F01-15` | Visitante não tem "Meus ingressos". | Sem cookie: `GET $WEB/my-tickets`. | `302` para `/login?next=/my-tickets`. |
| `C-F01-16` | Compra pela API de parceiros não entra em "Meus ingressos" de ninguém. | Comprar pela API (`POST $API/api/partner/events/{id}/purchases`) e abrir `/my-tickets` das contas existentes. | O `code` devolvido pela API não aparece em nenhuma página `/my-tickets`. |

### Suíte automatizada

| Item | O que verificar | Como verificar | Esperado |
|---|---|---|---|
| `C-F01-17` | A feature tem teste próprio e passa. | `docker compose -p catraca-gates -f compose.yaml -f compose.test.yaml --profile gates build && docker compose -p catraca-gates -f compose.yaml -f compose.test.yaml up -d && docker compose -p catraca-gates -f compose.yaml -f compose.test.yaml run --rm -T tests npm run test:integration` (ou, mais simples, `./scripts/gates.sh`). | `# fail 0`. Em particular passam as suítes `R13 — isolamento entre organizadores` e `identidade — cadastro, login e logout` (`tests/integration/access-control.test.ts`). |

---

## Mapeamento: critério do PRD → itens do contrato

| Critério do PRD | Regras | Itens que o comprovam |
|---|---|---|
| `AC-F01-01` | — | `C-F01-01`, `C-F01-02`, `C-F01-03`, `C-F01-17` |
| `AC-F01-02` | — | `C-F01-04`, `C-F01-05`, `C-F01-06`, `C-F01-17` |
| `AC-F01-03` | R13 | `C-F01-09`, `C-F01-10`, `C-F01-11`, `C-F01-17` |
| `AC-F01-04` | R13 | `C-F01-07`, `C-F01-17` |
| `AC-F01-05` | R09 | `C-F01-13`, `C-F01-14`, `C-F01-15`, `C-F01-17` |
| `AC-F01-06` | — | `C-F01-08`, `C-F01-17` |
| `XF-01` (`F01 -> F02`) | R13 | `C-F01-12`, `C-F01-09`, `C-F01-10` |
| `XF-02` (`F01 -> F03`) | R06, R09 | `C-F01-13`, `C-F01-16` |

Todo item desta tabela precisa ter veredito **aprovado**, com evidência, no relatório mais
recente em `features/F01-identidade/evaluations/`.
