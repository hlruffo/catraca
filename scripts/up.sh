#!/usr/bin/env bash
# Sobe TUDO a partir de um clone limpo, com a seed carregada, sem nenhum outro passo.
# Unico pre-requisito: Docker com Compose v2+.
set -euo pipefail

cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/common.sh
source scripts/lib/common.sh

require_docker

echo "==> construindo imagens"
compose_default build

echo "==> subindo banco, gateway simulado, migracao+seed, api e worker"
# depends_on garante a ordem: db saudavel -> migrate (migracoes + seed) -> api/worker.
compose_default up -d --remove-orphans

echo "==> aguardando a api responder em ${WEB_URL}/health"
wait_for_http "${WEB_URL}/health" 180

echo
echo "Catraca no ar."
echo "  Produto  (\$WEB): ${WEB_URL}"
echo "  API      (\$API): ${WEB_URL}"
echo "  Chave de parceiro (\$KEY): ${PARTNER_API_KEY_VALUE}"
echo
echo "Credenciais da seed (demonstracao):"
echo "  organizador A: ana@catraca.test    senha: ${SEED_PASSWORD_VALUE}"
echo "  organizador B: bruno@catraca.test  senha: ${SEED_PASSWORD_VALUE}"
echo "  participante:  carla@catraca.test  senha: ${SEED_PASSWORD_VALUE}"
echo
echo "Derrubar: ./scripts/down.sh    Gates: ./scripts/gates.sh"
