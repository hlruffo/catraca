#!/usr/bin/env bash
# Derruba TUDO que ./scripts/up.sh iniciou: nenhuma porta do produto responde e
# nenhum container do projeto continua rodando.
#
# Uso: ./scripts/down.sh [--volumes]
#   --volumes  remove tambem o volume do Postgres (apaga os dados).
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

require_docker

REMOVE_VOLUMES=0
for arg in "$@"; do
  case "${arg}" in
    --volumes | -v) REMOVE_VOLUMES=1 ;;
    *)
      echo "erro: opcao desconhecida '${arg}' (use --volumes)" >&2
      exit 1
      ;;
  esac
done

echo "==> derrubando o ambiente padrao (${COMPOSE_PROJECT_DEFAULT})"
if [ "${REMOVE_VOLUMES}" -eq 1 ]; then
  compose_default down --remove-orphans --volumes
else
  compose_default down --remove-orphans
fi

# A pilha dos gates e temporaria, mas pode ter sobrado de uma execucao interrompida.
if docker compose -p "${COMPOSE_PROJECT_GATES}" -f compose.yaml -f compose.test.yaml ps -q 2>/dev/null | grep -q .; then
  echo "==> derrubando a pilha de gates (${COMPOSE_PROJECT_GATES})"
  compose_gates down --remove-orphans --volumes
fi

echo "==> verificando"
remaining="$(docker ps --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_DEFAULT}" --format '{{.Names}}')"
if [ -n "${remaining}" ]; then
  echo "erro: containers do projeto ainda rodando:" >&2
  echo "${remaining}" >&2
  exit 1
fi

if curl -fsS -o /dev/null --max-time 2 "${WEB_URL}/health" 2>/dev/null; then
  echo "erro: ${WEB_URL}/health continua respondendo" >&2
  exit 1
fi

echo "ok: nenhum container do projeto rodando e ${WEB_URL} nao responde."
