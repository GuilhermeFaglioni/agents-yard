# Passo 8.09 — Wrapper de CLI na Bash

Antes de cada comando Bash, Claude Code carrega `CLAUDE_ENV_FILE`. O runner cria esse
script por turno, com modo `0600`, para recolocar o diretório dos wrappers no início de
`PATH` e exportar `YARD_CLI_SOCKET`, mesmo após a Bash restaurar o snapshot do shell do
usuário. O proxy registra falha de resolução e de credencial sem valores secretos. Se não
resolver o binário host, ainda monta um wrapper fail-closed, impedindo que a Bash chame
diretamente um binário encontrado no PATH do perfil. A whitelist de `--json` do `gh`
espelha os campos reportados pela CLI para search/list; campos desconhecidos continuam
exigindo aprovação.
