# Passo 8.09 — Wrapper de CLI na Bash

Antes de cada comando Bash, Claude Code carrega `CLAUDE_ENV_FILE`. O runner cria esse
script por turno, com modo `0600`, para recolocar o diretório dos wrappers no início de
`PATH` e exportar `YARD_CLI_SOCKET`, mesmo após a Bash restaurar o snapshot do shell do
usuário. O proxy registra, sem valores secretos, cada CLI vinculada ignorada e quando
nenhum wrapper pôde ser montado. A whitelist de `--json` do `gh` deve espelhar os campos
suportados pelo subcomando instalado; campos desconhecidos continuam exigindo aprovação.
