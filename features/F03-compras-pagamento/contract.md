# Contrato — F03: Compras e pagamento assíncrono

## Pré-requisitos

Clone na branch avaliada, Docker Compose v2+ e Node LTS. Execute `./scripts/up.sh`; consulte URLs no README. Perfil padrão usa latências reais do brief; os gates usam somente o perfil rápido isolado.

## Itens verificáveis

| ID | Verificação | Esperado |
|---|---|---|
| C-F03-01 | Comprar por vitrine e API com cartão válido. | Ingresso `pending` e retorno antes da resposta do gateway; job e ingresso são atômicos (R06). |
| C-F03-02 | Comprar e verificar lugares antes da resposta; aguardar aprovação/recusa. | Pendente ocupa lugar; aprovado confirma; recusado libera lugar (R05, R08). |
| C-F03-03 | Rodar worker padrão com finais 0001–0004 e outro final. | Resultado/latência conforme tabela do brief (R08). |
| C-F03-04 | Rodar `npm run test:concurrency` no ambiente de gates. | Rodadas repetidas em eventos novos; cada rajada tem exatamente 5 respostas 202, 25 respostas 409 e no máximo 5 ingressos ocupando vaga (R07). |
| C-F03-05 | Informar cartão diferente de 16 dígitos e inspecionar pagamento persistido. | Rejeição antes de criar ingresso; somente token mascarado persistido. |
| C-F03-06 | Cancelar evento com pagamento pendente lento e esperar resultado tardio. | Ingresso segue `cancelled`/`refunded`; worker registra `ignored_late` (R11). |
| C-F03-07 | Comprar em ambos canais e consultar ticket. | Código único; mesmo serviço `purchaseTicket`; canais compartilham lotação (R09). |
| C-F03-08 | Executar testes unitários de tickets/cartões/gateway, integração de cancelamento/canais e teste de concorrência na pilha Compose. | As suítes específicas de compra e pagamento passam; o gate global é registrado separadamente em `docs/fluxo-avaliador.md`. |

## Mapeamento PRD

| Critério | Itens |
|---|---|
| AC-F03-01, AC-F03-02, AC-F03-03, AC-F03-04 | C-F03-01, C-F03-02, C-F03-03 |
| AC-F03-05, AC-F03-06 | C-F03-04 |
| AC-F03-07 | C-F03-07 |
| AC-F03-08 | C-F03-05 |
| XF-02, XF-04, XF-08, XF-11 | C-F03-01, C-F03-02, C-F03-04, C-F03-07 |
| XF-07 | C-F03-02, C-F03-06 |

## Arquivos de evidência

`tests/concurrency/seat-limit.test.ts`, `tests/integration/cancellation.test.ts`, `cross-channel.test.ts`; `src/services/purchases.ts`, `payments.ts`, `src/worker/index.ts`.
