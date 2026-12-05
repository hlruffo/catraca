#!/usr/bin/env bash
# Funcoes compartilhadas pelos scripts de harness.

COMPOSE_PROJECT_DEFAULT="${COMPOSE_PROJECT_DEFAULT:-catraca}"
COMPOSE_PROJECT_GATES="${COMPOSE_PROJECT_GATES:-catraca-gates}"
WEB_PORT="${WEB_PORT:-3000}"
WEB_URL="http://localhost:${WEB_PORT}"
PARTNER_API_KEY_VALUE="${PARTNER_API_KEY:-catraca_demo_partner_key}"
SEED_PASSWORD_VALUE="${SEED_PASSWORD:-catraca-demo-123}"

export WEB_PORT

compose_default() {
  docker compose -p "${COMPOSE_PROJECT_DEFAULT}" -f compose.yaml "$@"
}

compose_gates() {
  docker compose -p "${COMPOSE_PROJECT_GATES}" -f compose.yaml -f compose.test.yaml "$@"
}

require_docker() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "erro: docker nao encontrado. Instale o Docker e tente de novo." >&2
    exit 1
  fi
  if ! docker compose version >/dev/null 2>&1; then
    echo "erro: 'docker compose' (v2+) nao esta disponivel." >&2
    exit 1
  fi
  if ! docker info >/dev/null 2>&1; then
    echo "erro: o daemon do Docker nao esta respondendo." >&2
    exit 1
  fi
}

# wait_for_http <url> <timeout-seconds>
wait_for_http() {
  local url="$1" timeout="${2:-120}" waited=0
  while [ "${waited}" -lt "${timeout}" ]; do
    if curl -fsS -o /dev/null --max-time 3 "${url}" 2>/dev/null; then
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
    if [ $((waited % 15)) -eq 0 ]; then
      echo "    ... ${waited}s aguardando ${url}"
    fi
  done
  echo "erro: ${url} nao respondeu em ${timeout}s" >&2
  return 1
}
