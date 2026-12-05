# Contrato — F02: Eventos e gestão

## Pré-requisitos

Clone na branch avaliada; Docker Compose v2+ e Node LTS. Inicie com `./scripts/up.sh`; URLs e contas estão no README. Use organizador A para criar eventos.

## Itens verificáveis

| ID | Verificação | Esperado |
|---|---|---|
| C-F02-01 | Criar evento com campo ausente, preço zero ou capacidade fracionária; tentar data passada ao criar e editar. | Rejeição sem persistência; data futura exigida (R01). |
| C-F02-02 | Criar evento e consultar vitrine/API antes da publicação; publicar e consultar novamente. | Nascido `draft`, invisível até publicar, visível depois (R02). |
| C-F02-03 | Editar preço e capacidade de evento com vendas. | Aumentar capacidade funciona; reduzir abaixo de pendentes+confirmados falha. Preço novo não altera compras antigas (R03). |
| C-F02-04 | Abrir `/organizer/events/{id}` após criação. | Endereço próprio reúne edição, publicação, cancelamento, check-in e painel (R04). |
| C-F02-05 | Cancelar publicado; tentar listar, comprar, editar e republicar. | Sai da vitrine/API; não vende nem pode ser editado/republicado (R11). |
| C-F02-06 | Com sessão de B acessar lista, detalhe e operações sobre evento de A. | Lista não contém o evento; detalhe/operações dão 404 sem dados (R13). |
| C-F02-07 | Executar `tests/integration/evaluator-flow.test.ts` e `access-control.test.ts` no ambiente Compose. | Suítes de eventos e autorização passam; não depende do gate global de artefatos. |

## Mapeamento PRD

| Critério | Itens |
|---|---|
| AC-F02-01, AC-F02-02 | C-F02-01 |
| AC-F02-03, AC-F02-04 | C-F02-02 |
| AC-F02-05, AC-F02-08 | C-F02-04 |
| AC-F02-06 | C-F02-03 |
| AC-F02-07 | C-F02-06 |
| AC-F02-09 | C-F02-05 |
| XF-01 | C-F02-06 |
| XF-04, XF-06, XF-10 | C-F02-02, C-F02-03, C-F02-05 |

## Arquivos de evidência

`tests/integration/evaluator-flow.test.ts`, `access-control.test.ts`, `partner-api.test.ts`; `src/services/events.ts`.
