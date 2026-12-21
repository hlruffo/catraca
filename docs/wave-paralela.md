# Registro da wave paralela

## Situação publicada

A Wave 1 corrigida foi executada em duas branches independentes, criadas a partir do mesmo estado-base da `main`, sem compartilhar os commits de implementação entre F01 e F02. Cada branch recebeu sua própria alteração e seu próprio PR; ambos foram integrados à `main` e continuam publicados para preservar a evidência.

| Feature/wave | Branch | PR | Commit próprio | Parent comum | Estado |
|---|---|---|---|---|---|
| F01 — Identidade e acesso | `wave/f01-identidade-paralela` | [PR #4](https://github.com/hlruffo/catraca/pull/4) | `36d1761` | `076ef76` | merged |
| F02 — Eventos e gestão | `wave/f02-eventos-paralela` | [PR #5](https://github.com/hlruffo/catraca/pull/5) | `6d02d2d` | `076ef76` | merged |
| Integração final e gates | `wave/f03-integracao-final` | [PR #3](https://github.com/hlruffo/catraca/pull/3) | `4692255` | `076ef76` | merged |

Os PRs #4 e #5 são a evidência válida da wave paralela: cada um tem um único commit próprio, ambos partem de `076ef76`, e nenhum contém o commit do outro. O PR #4 cobre cadastro, sessão, logout e autorização de participante; o PR #5 cobre publicação, vitrine e isolamento entre organizadores.

Os PRs históricos #1 e #2 foram mantidos no GitHub para não reescrever o histórico, mas não são usados como evidência da Wave 1 paralela: o PR #2 incorporava `fac28c1` e foi publicado sequencialmente. A correção está demonstrada pelos PRs #4 e #5.

## Observação de rastreabilidade

As branches permanecem publicadas e os commits podem ser comparados diretamente contra o parent comum. A ordem de merge não altera a independência: a implementação de F01 e F02 foi preparada em branches separadas antes dos merges, sem uma branch conter o commit da outra.
