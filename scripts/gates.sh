#!/usr/bin/env bash
# Gates do projeto. Roda em pilha isolada (project "catraca-gates"), sem tocar no
# ambiente padrao e sem publicar portas, entao pode rodar com o produto no ar.
#
# Gates, nesta ordem:
#   1. artefatos  - PRD/specs/contratos/relatorios/estado coerentes (Node puro, sem Docker)
#   2. typecheck  - tsc --noEmit
#   3. unit       - regras puras do dominio (R01..R12) e tabela do gateway
#   4. integracao - produto no ar: web, API de parceiros, cancelamento, painel, seed
#   5. concorrencia - 30 compras simultaneas em lotacao 5, em rodadas repetidas (R07)
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

KEEP_STACK="${KEEP_GATES_STACK:-0}"

cleanup() {
  local status=$?
  if [ "${KEEP_STACK}" != "1" ]; then
    echo "==> limpando a pilha de gates"
    compose_gates down --remove-orphans --volumes >/dev/null 2>&1 || true
  fi
  exit "${status}"
}

step() { echo; echo "============ gate: $* ============"; }

# ---------------------------------------------------------------- gate 1
step "artefatos de especificacao e estado"
if ! command -v node >/dev/null 2>&1; then
  echo "erro: Node.js LTS e necessario para o gate de artefatos." >&2
  exit 1
fi
node gates/check-artifacts.mjs

require_docker
trap cleanup EXIT

echo
echo "==> construindo as imagens (inclui o runner de testes)"
# `--profile gates` e obrigatorio aqui: sem ele o `build` ignora o servico `tests`
# (que vive nesse perfil) e o `run` adiante reaproveitaria uma imagem velha.
compose_gates --profile gates build

# ---------------------------------------------------------------- gate 2
step "typecheck (tsc --noEmit)"
compose_gates run --rm --no-deps -T tests npm run typecheck

# ---------------------------------------------------------------- gate 3
step "testes unitarios"
compose_gates run --rm --no-deps -T tests npm run test:unit

# ---------------------------------------------------------------- gates 4 e 5
echo
echo "==> subindo pilha isolada de testes (gateway em perfil rapido)"
compose_gates up -d --remove-orphans

step "testes de integracao (produto no ar)"
compose_gates run --rm -T tests npm run test:integration

step "testes de concorrencia (R07)"
compose_gates run --rm -T tests npm run test:concurrency

echo
echo "================================================"
echo " TODOS OS GATES PASSARAM"
echo "================================================"
