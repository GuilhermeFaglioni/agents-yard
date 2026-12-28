#!/usr/bin/env bash
# Aplica uma versão já extraída em releases/<commit>. Saídas: 0 no ar, 75 erro passageiro antes de mexer no que
# está no ar, 1 falhou e a versão anterior voltou.
set -Eeuo pipefail
commit=$1
VERSAO_DIR=$(cd "$(dirname "$0")/.." && pwd)
source "$VERSAO_DIR/deploy/comum.sh"
cd "$RAIZ"
anterior=$(basename "$(readlink atual 2>/dev/null || true)")
ESPERA_AGENTES=${ESPERA_AGENTES:-600}
etapa=preparar
mexeu=0
migrou=0
copia=

passo() {
  etapa=$1
  echo "$1" >estado/etapa
  anotar "$commit" aplicando "$1"
  echo "== $1"
}
migracoes() { sql "$1" 'select count(*) from drizzle.__drizzle_migrations' 2>/dev/null || echo 0; }
banco_pronto() {
  compose "$1" up -d --wait postgres
}
no_ar() { # espera a versão responder
  local i
  for ((i = 0; i < ${ESPERA_SUBIR:-120}; i++)); do
    [[ $(curl -fsS -m 3 http://127.0.0.1:3000/api/health 2>/dev/null) == *"\"version\":\"$1\""* ]] && return 0
    sleep 1
  done
  return 1
}
runner_online() {
  local i
  for ((i = 0; i < 60; i++)); do
    [ "$(sql "$1" 'select count(*) from machines where online' 2>/dev/null)" -gt 0 ] 2>/dev/null && return 0
    sleep 1
  done
  return 1
}
tem_maquina() { # só diz que não há com uma contagem válida igual a zero; na dúvida, o runner é conferido
  local i n
  for ((i = 0; i < 5; i++)); do
    n=$(sql "$1" 'select count(*) from machines' 2>/dev/null) || n=
    case $n in
      0) return 1 ;;
      '' | *[!0-9]*) sleep 2 ;;
      *) return 0 ;;
    esac
  done
  return 0
}
# O servidor novo pode ter recebido mensagens antes de falhar: o banco descartado fica guardado, e sem isso não se
# restaura por cima. Sem banco (restauração cortada no meio), não há o que guardar.
guardar_descartado() { # guardar_descartado <commit>
  local existe destino
  existe=$(compose "$1" exec -T postgres psql -U agents_yard -d postgres -Atqc \
    "select count(*) from pg_database where datname = 'agents_yard'" </dev/null) || return 1
  [ "$existe" != 0 ] || return 0
  destino="$RAIZ/backups/descartado-$(date +%Y%m%d-%H%M%S)-${commit:0:8}.dump"
  copiar_banco "$1" "$destino" || return 1
  echo "Banco descartado guardado em $destino" >&2
}
restaurar() { # restaurar <commit>: banco igual à cópia
  compose "$1" exec -T postgres dropdb -U agents_yard --force --if-exists agents_yard </dev/null &&
    compose "$1" exec -T postgres createdb -U agents_yard agents_yard </dev/null &&
    compose "$1" exec -T postgres pg_restore -U agents_yard -d agents_yard --exit-on-error <"$copia"
}
voltar() {
  trap - ERR
  set +e
  echo "Falhou em: $etapa" >&2
  if [ "$mexeu" = 0 ]; then
    [ -n "$anterior" ] && anotar "$commit" aplicando "$etapa"
    exit 75
  fi
  systemctl stop agents-yard-runner
  compose "$commit" logs --tail 60 server >&2
  if [ -z "$anterior" ]; then
    anotar "$commit" falhou "$etapa"
    rm -f estado/em-andamento
    exit 1
  fi
  compose "$commit" stop server
  if [ "$migrou" = 1 ]; then
    echo '== voltando o banco' >&2
    if ! { guardar_descartado "$anterior" && restaurar "$anterior"; }; then
      # Não sobe código antigo sobre banco incompleto; a cópia fica guardada.
      anotar "$commit" falhou 'voltar o banco'
      echo "ERRO GRAVE: o banco não voltou. Cópia em $copia" >&2
      exit 1
    fi
  fi
  compose "$anterior" up -d
  no_ar "$anterior" || echo 'ERRO GRAVE: a versão anterior também não respondeu.' >&2
  systemctl start agents-yard-runner
  rm -f estado/em-andamento
  anotar "$commit" falhou "$etapa"
  exit 1
}
trap voltar ERR

passo construir
# Retomada ou volta de versão: aproveita o que já está construído.
if ! docker image inspect "agents-yard:$commit" >/dev/null 2>&1; then
  docker build --quiet --tag "agents-yard:$commit" --file "$VERSAO_DIR/Dockerfile" "$VERSAO_DIR" >/dev/null 2>estado/construcao.log ||
    { tail -40 estado/construcao.log >&2; false; }
fi
if [ ! -x "$VERSAO_DIR/bin/agents-yard-runner" ]; then
  mkdir -p "$VERSAO_DIR/bin"
  docker build --quiet --file "$VERSAO_DIR/deploy/runner.Dockerfile" --output "$VERSAO_DIR/bin" "$VERSAO_DIR/runner"
fi

passo claude
claude_versao=$(tr -d '[:space:]' <"$VERSAO_DIR/deploy/claude-versao")
if [ "$(runuser -u yard -- /home/yard/.local/bin/claude --version 2>/dev/null | cut -d' ' -f1)" != "$claude_versao" ]; then
  curl -fsSL https://claude.ai/install.sh -o "$RAIZ/estado/instalar-claude.sh"
  runuser -u yard -- env HOME=/home/yard bash -s "$claude_versao" <"$RAIZ/estado/instalar-claude.sh"
fi

passo codex
# Opcional: só a assinatura do ChatGPT depende dele. Sem o Codex, a versão nova entra e a tela avisa que falta.
if ! bash "$VERSAO_DIR/deploy/codex.sh" "$VERSAO_DIR" "$RAIZ/codex"; then
  echo 'Aviso: o Codex não foi instalado. Para tentar de novo: atualizar --forcar' >&2
fi

banco_pronto "$commit"
passo 'esperar agentes'
if [ -n "$anterior" ] && [ ! -e estado/em-andamento ]; then
  fim=$((SECONDS + ESPERA_AGENTES))
  while [ "$(sql "$anterior" "select count(*) from agent_runs where status = 'running'")" -gt 0 ] && [ $SECONDS -lt $fim ]; do
    sleep 5
  done
fi

# Daqui em diante há interrupção; qualquer erro volta tudo.
passo 'copiar banco'
mexeu=1
systemctl stop agents-yard-runner 2>/dev/null || true
[ -z "$anterior" ] || compose "$anterior" stop server
if [ -s estado/em-andamento ] && [ -s "$(cat estado/em-andamento)" ]; then
  # Retomada: não dá para saber onde parou, então recomeça da cópia de antes da interrupção.
  copia=$(cat estado/em-andamento)
  migrou=1
  [ -z "$anterior" ] || compose "$commit" stop server
  guardar_descartado "$commit" && restaurar "$commit" || false
else
  copia="$RAIZ/backups/antes-$(date +%Y%m%d-%H%M%S)-${commit:0:8}.dump"
  copiar_banco "$commit" "$copia"
  echo "$copia" >estado/em-andamento
  sync
fi

passo migrar
antes=$(migracoes "$commit")
# O drizzle aplica tudo numa transação, mas a contagem decide se o banco precisa voltar.
rc=0
compose "$commit" run --rm -T --no-deps --workdir /app/packages/db server bun run migrate </dev/null || rc=$?
[ "$(migracoes "$commit")" = "$antes" ] || migrou=1
[ "$rc" = 0 ]
if [ -z "$anterior" ] && grep -qE '^SEED_PASSWORD=.+$' "$APP_ENV"; then
  # Compatibilidade com instalações antigas preparadas com seed.
  compose "$commit" run --rm -T --no-deps server bun apps/server/src/seed-cli.ts </dev/null >/dev/null
fi

passo subir
compose "$commit" up -d --remove-orphans
no_ar "$commit"

passo runner
install -m 644 "$VERSAO_DIR"/deploy/systemd/* /etc/systemd/system/
ln -sfn "releases/$commit" atual.novo
mv -T atual.novo atual
systemctl daemon-reload
sql "$commit" 'update machines set online = false'
systemctl restart agents-yard-runner
if tem_maquina "$commit"; then
  if ! runner_online "$commit"; then
    journalctl -u agents-yard-runner -n 30 --no-pager >&2 || true
    [ -z "$anterior" ] || ln -sfn "releases/$anterior" atual
    false
  fi
else
  echo 'Sem máquina cadastrada; o runner entra depois do primeiro cadastro.'
fi

trap - ERR
rm -f estado/em-andamento
anotar "$commit" ok pronto
echo "== no ar: $commit"
# Arrumação: nada aqui desfaz a publicação.
set +e
bash -n "$VERSAO_DIR/deploy/atualizar" && install -m 755 "$VERSAO_DIR/deploy/atualizar" "$RAIZ/bin/.atualizar" &&
  mv "$RAIZ/bin/.atualizar" "$RAIZ/bin/atualizar"
install -m 755 "$VERSAO_DIR/deploy/agents-yard" /usr/local/bin/agents-yard
systemctl enable --now agents-yard-atualizar.timer agents-yard-backup.timer
ls -1t backups/antes-*.dump 2>/dev/null | tail -n +11 | xargs -r rm -f
ls -1t backups/descartado-*.dump 2>/dev/null | tail -n +6 | xargs -r rm -f
ls -1t releases | grep -vxe "$commit" -e "${anterior:-nenhuma}" | tail -n +2 | while read -r velha; do
  rm -rf "releases/${velha:?}"
  docker image rm "agents-yard:$velha"
done
for codex in codex/*; do # sobra só o Codex que alguma versão guardada usa
  case " $(readlink releases/*/bin/codex | tr '\n' ' ') " in
    *"/$codex/bin/codex "*) ;;
    *) rm -rf "${codex:?}" ;;
  esac
done
docker image prune -f
docker builder prune -f --keep-storage 8GB
exit 0
