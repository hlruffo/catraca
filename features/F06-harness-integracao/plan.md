# Plano — F06: Harness e integração

1. Configurar serviços e healthchecks com Compose e Dockerfile reproduzíveis.
2. Fazer subida aplicar migrations e seed automaticamente; garantir reexecução idempotente.
3. Implementar derrubada e limpeza de pilhas temporárias.
4. Encadear gates de documentação, typecheck, unidade, integração e rajadas concorrentes.
5. Documentar comandos, contas e contratos; registrar o limite de publicação dos PRs.

## Gate

Clone limpo: `./scripts/up.sh`, `./scripts/seed.sh`, `./scripts/gates.sh`, `./scripts/down.sh`, depois nova subida. Verificar healthcheck e que não sobram containers.
