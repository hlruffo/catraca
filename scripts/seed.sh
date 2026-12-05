#!/usr/bin/env bash
# Roda migracoes + seed contra o ambiente padrao. Idempotente: pode rodar de novo
# sem erro. O ./scripts/up.sh ja faz isso automaticamente.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

require_docker
compose_default up -d db
compose_default run --rm -T migrate
