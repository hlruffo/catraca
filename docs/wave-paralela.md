# Registro da wave paralela

## Situação publicada

A Wave 1 foi publicada no GitHub com branches distintas e PRs reais. Os PRs foram integrados na `main` na ordem F01, F02 e integração final. Os branches continuam publicados para preservar a evidência.

| Feature/wave | Branch | PR | Commit-base da branch | Estado |
|---|---|---|---|---|
| F01 — Identidade e base do MVP | `wave/f01-identidade` | [PR #1](https://github.com/hlruffo/catraca/pull/1) | `fac28c1` | merged |
| F02 — Eventos e contratos cross-feature | `wave/f02-eventos` | [PR #2](https://github.com/hlruffo/catraca/pull/2) | `44b9021` | merged |
| Integração final e gates | `wave/f03-integracao-final` | [PR #3](https://github.com/hlruffo/catraca/pull/3) | `4692255` | merged |

Os PRs preservam os commits e as branches no GitHub. A ordem de merge foi PR #1, PR #2 e PR #3; a `main` remota atual é o merge da integração final.

## Observação de rastreabilidade

A implementação funcional foi construída inicialmente em commits locais e depois publicada em branches distintas para manter os artefatos e a revisão visíveis no GitHub. Não são atribuídos agentes ou trabalhos paralelos que não tenham evidência no histórico; a tabela acima contém somente URLs e SHAs verificáveis.
