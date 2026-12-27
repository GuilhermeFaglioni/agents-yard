#!/usr/bin/env bash
# Processo do serviço do runner: espera o servidor e o primeiro cadastro, e então vira o runner.
set -euo pipefail
# `cd -P` antes do `..`: esta pasta é alcançada pelo link `atual`.
RAIZ=$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && cd ../.. && pwd -P)
while IFS='=' read -r nome valor; do
  [ -z "$nome" ] || export "$nome=$valor"
done <"$RAIZ/config/.env.runner"
until curl -fsS -m 3 "http://127.0.0.1:$PORTA/api/setup" 2>/dev/null | grep -q '"pending":false'; do sleep 2; done
cd "$RUNNER_HOME"
exec "$RAIZ/atual/runner" "$@"
