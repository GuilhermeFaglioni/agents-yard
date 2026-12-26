# Funções dos scripts de produção. Uso: `source`, com VERSAO_DIR apontando para a versão.
RAIZ=${RAIZ:-/opt/agents-yard}
APP_ENV=/etc/agents-yard/app.env

compose() { # compose <commit> <argumentos do docker compose>
  local versao=$1
  shift
  APP_VERSION=$versao docker compose --env-file "$APP_ENV" --project-directory "$RAIZ" \
    -f "$RAIZ/releases/$versao/docker-compose.yml" \
    -f "$RAIZ/releases/$versao/deploy/compose.producao.yml" "$@"
}
sql() { # sql <commit> <consulta>
  compose "$1" exec -T postgres psql -U agents_yard -d agents_yard -Atqc "$2" </dev/null
}
copiar_banco() { # copiar_banco <commit> <arquivo>: só aparece com o nome final se terminou
  compose "$1" exec -T postgres pg_dump -U agents_yard -d agents_yard -Fc </dev/null >"$2.parcial" &&
    mv "$2.parcial" "$2"
}
anotar() { # anotar <commit> <aplicando|ok|falhou> <etapa>: lido por GET /api/health
  printf '{"commit":"%s","resultado":"%s","etapa":"%s","em":"%s"}\n' "$1" "$2" "$3" "$(date -u +%FT%TZ)" \
    >"$RAIZ/estado/.novo"
  chmod 644 "$RAIZ/estado/.novo"
  mv "$RAIZ/estado/.novo" "$RAIZ/estado/estado.json"
}
