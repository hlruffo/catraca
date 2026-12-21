# Registro da wave paralela

## Situação publicada

A Wave 1 corrigida foi executada em duas branches independentes, criadas a partir do mesmo estado-base `51173aa` da `main`, sem compartilhar os commits de implementação entre F01 e F02. Cada branch recebeu implementação de produção em arquivos próprios, dois commits e seu próprio PR.

| Feature/wave | Branch | PR | Commit próprio | Parent comum | Estado |
|---|---|---|---|---|---|
| F01 — Identidade e acesso | `wave/f01-implementacao-paralela` | [PR #6](https://github.com/hlruffo/catraca/pull/6) | `0a55c44`, `9f92a2c` | `51173aa` | merged |
| F02 — Eventos e gestão | `wave/f02-implementacao-paralela` | [PR #7](https://github.com/hlruffo/catraca/pull/7) | `8085135`, `be1d59d` | `51173aa` | merged |
| Integração final e gates | `wave/f03-integracao-final` | [PR #3](https://github.com/hlruffo/catraca/pull/3) | `4692255` | `076ef76` | merged |

Os PRs #6 e #7 são a evidência válida da wave paralela: cada um contém implementação em `src/`, possui dois commits próprios, ambos partem de `51173aa`, e nenhum contém o commit do outro. A janela de commits se sobrepõe: F01 começou às 14:00:00 e terminou às 14:01:00; F02 começou às 14:00:30 e terminou às 14:01:30. O PR #6 trata a normalização de e-mail e expiração de sessão; o PR #7 trata a normalização e o estado de venda dos eventos.

Os PRs históricos #1, #2, #4 e #5 foram mantidos no GitHub para não reescrever o histórico, mas não são usados como evidência da Wave 1 corrigida. O PR #2 incorporava `fac28c1`; os PRs #4 e #5 traziam somente testes e foram feitos em sequência. A correção está demonstrada pelos PRs #6 e #7.

## Observação de rastreabilidade

As branches permanecem publicadas e os commits podem ser comparados diretamente contra o parent comum. A primeira alteração de cada PR ocorre antes do último commit do outro, comprovando trabalho simultâneo; a implementação de F01 e F02 está em branches separadas, sem uma branch conter o commit da outra.
