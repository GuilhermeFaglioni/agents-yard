#!/usr/bin/env bash
# Instala ou atualiza o Agents Yard neste computador (Mac, Linux ou Windows com WSL).
#
# O que faz: confere os requisitos, baixa o pacote do seu sistema, confere o SHA-256, extrai em ~/agents-yard e sobe
# o Agents Yard em http://localhost. Não usa sudo e não instala outros programas. Pode rodar de novo: conserta ou
# atualiza, sem trocar segredos e sem apagar dados.
#
# Saídas: 0 pronto · 1 falhou · 2 falta algum requisito (nada foi mudado).
set -euo pipefail

BASE=${AGENTS_YARD_BASE:-https://agentsyard.faglionidev.com/instalar}
RAIZ=${AGENTS_YARD_DIR:-$HOME/agents-yard}
CLAUDE_MINIMO=__CLAUDE__
FALTAS=
# Terminal sem sessão de login (comum em ferramentas de IA): o systemd do usuário fica neste endereço.
if [ -z "${XDG_RUNTIME_DIR:-}" ] && [ -d "/run/user/$(id -u)" ]; then
  XDG_RUNTIME_DIR=/run/user/$(id -u)
  export XDG_RUNTIME_DIR
fi

falta() { FALTAS="$FALTAS
  - $1"; }
tem() { command -v "$1" >/dev/null 2>&1; }
versao_menor() { # versao_menor <a> <b>: verdadeiro quando a < b
  awk -v a="$1" -v b="$2" 'BEGIN { n = split(a, x, "."); m = split(b, y, "."); if (m > n) n = m
    for (i = 1; i <= n; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 } exit 1 }'
}
soma() { if tem sha256sum; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
baixar() { curl -fsSL --proto '=https,file' --proto-redir '=https' --retry 3 -o "$2" "$BASE/$1"; }

# Uma execução por vez. A trava é do sistema (some com o processo) e segue aberta, no descritor 9, até o fim.
travar() {
  mkdir -p "$RAIZ/estado"
  exec 9>"$RAIZ/estado/trava"
  if tem flock; then
    flock -n 9
  else
    perl -MFcntl=:flock -e 'open(my $t, ">&=", 9) or exit 1; flock($t, LOCK_EX | LOCK_NB) or exit 1'
  fi || {
    echo 'Já há uma instalação ou atualização em andamento. Espere ela terminar e tente de novo.'
    exit 1
  }
}
# Deixa a pasta da versão igual aos arquivos conferidos agora; se ela já existe e está certa, não mexe.
colocar() { # colocar <pasta conferida> <versão>
  local versoes=$RAIZ/versoes velha nome
  # Troca interrompida antes: devolve a pasta que tinha saído do lugar.
  for velha in "$versoes"/.antiga-*; do
    [ -d "$velha" ] || continue
    nome=${velha##*/.antiga-}
    if [ -d "$versoes/$nome" ]; then rm -rf "$velha"; else mv "$velha" "$versoes/$nome"; fi
  done
  if diff -r "$1" "$versoes/$2" >/dev/null 2>&1; then
    chmod 755 "$versoes/$2"/{agents-yard,runner,runner.sh,instalar.sh}
    return
  fi
  rm -rf "$versoes/.nova"
  cp -R "$1" "$versoes/.nova"
  [ ! -d "$versoes/$2" ] || mv "$versoes/$2" "$versoes/.antiga-$2"
  mv "$versoes/.nova" "$versoes/$2"
  rm -rf "$versoes/.antiga-$2"
}

conferir_maquina() {
  case $CLAUDE_MINIMO in *[!0-9.]*) echo 'Use o instalar.sh publicado no site, não o do código.'; exit 1 ;; esac
  case $(uname -s) in
    Darwin) SO=mac ;;
    Linux) SO=linux ;;
    *) echo 'Este sistema não é suportado. No Windows, use o WSL: https://learn.microsoft.com/windows/wsl/install'; exit 2 ;;
  esac
  case $(uname -m) in
    arm64 | aarch64) ARQ=arm64 ;;
    x86_64 | amd64) ARQ=amd64 ;;
    *) echo "Processador não suportado: $(uname -m)"; exit 2 ;;
  esac
  # Terminal do Intel emulado num Mac com Apple silicon: usa o pacote nativo.
  if [ "$SO" = mac ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then ARQ=arm64; fi
  if [ "$(id -u)" = 0 ] && [ "${AGENTS_YARD_ROOT:-}" != 1 ]; then
    falta 'Rodar com o seu usuário, sem sudo e sem ser root.'
  fi
  case $RAIZ in
    /*) ;;
    *) falta 'AGENTS_YARD_DIR precisa ser um caminho completo.' ;;
  esac
  case $RAIZ in
    *[][*?{}\"\'\$\`\\,:]*) falta "A pasta $RAIZ tem caractere não suportado no nome. Defina AGENTS_YARD_DIR com outra." ;;
  esac
  local programa
  for programa in curl tar awk openssl; do
    tem "$programa" || falta "Programa '$programa'."
  done
  tem sha256sum || tem shasum || falta "Programa 'sha256sum'."

  if ! tem docker; then
    if [ "$SO" = mac ]; then
      falta 'Docker. Instale o OrbStack (https://orbstack.dev) ou o Docker Desktop (https://docker.com) e abra uma vez.'
    else
      falta 'Docker com Compose: https://docs.docker.com/engine/install'
    fi
  elif ! docker info >/dev/null 2>&1; then
    falta 'O Docker está instalado, mas não respondeu. Abra o Docker. No Linux, seu usuário precisa estar no grupo docker.'
  elif versao_menor "$(docker compose version --short 2>/dev/null | sed 's/^v//;s/[^0-9.].*//')" 2.20; then
    falta 'Docker Compose 2.20 ou mais novo (docker compose version).'
  fi

  if ! tem claude; then
    falta 'Claude Code: https://claude.com/claude-code'
  elif versao_menor "$(claude --version 2>/dev/null | cut -d' ' -f1)" "$CLAUDE_MINIMO"; then
    falta "Claude Code $CLAUDE_MINIMO ou mais novo (claude update)."
  fi

  if [ "$SO" = linux ]; then
    if ! systemctl --user show-environment >/dev/null 2>&1; then
      falta 'systemd do usuário (veja "systemd" no INSTALAR.txt).'
    fi
    if ! tem bwrap || ! tem socat; then
      falta 'bubblewrap e socat, que isolam os comandos dos agentes (Ubuntu/Debian: sudo apt install bubblewrap socat).'
    elif ! bwrap --ro-bind / / --unshare-net true >/dev/null 2>&1; then
      falta 'O bubblewrap não consegue isolar processos aqui. No Ubuntu 24.04 ou mais novo, veja "bubblewrap" no INSTALAR.txt.'
    fi
  fi
  local livre
  livre=$(df -Pk "$HOME" | awk 'NR == 2 { print int($4 / 1048576) }')
  [ "${livre:-99}" -ge 5 ] || falta "5 GB livres no disco (há ${livre} GB)."

  if [ -n "$FALTAS" ]; then
    echo "Falta o seguinte para instalar o Agents Yard. Nada foi mudado.$FALTAS"
    exit 2
  fi
}

principal() {
  echo 'Agents Yard, versão alpha (de teste): pode falhar ou mudar sem aviso. Mantenha cópia do que importa.'
  conferir_maquina
  if [ "${1:-}" = --conferir ]; then
    echo 'Tudo certo para instalar.'
    return
  fi
  local pacote="agents-yard-$SO-$ARQ.tar.gz" tmp esperada versao
  tmp=$(mktemp -d)
  # shellcheck disable=SC2064
  trap "rm -rf '$tmp'" EXIT
  echo "== baixando $pacote"
  baixar SHA256SUMS "$tmp/SHA256SUMS" && baixar "$pacote" "$tmp/$pacote" || {
    echo 'Não consegui baixar o pacote. Confira a internet e tente de novo.'
    exit 1
  }
  esperada=$(awk -v p="$pacote" '$2 == p { print $1 }' "$tmp/SHA256SUMS")
  if [ -z "$esperada" ] || [ "$(soma "$tmp/$pacote")" != "$esperada" ]; then
    echo 'O pacote baixado não confere com o SHA-256 publicado. Nada foi instalado.'
    exit 1
  fi
  mkdir "$tmp/pacote"
  tar -xzf "$tmp/$pacote" -C "$tmp/pacote"
  versao=$(cat "$tmp/pacote/VERSAO")
  case $versao in
    '' | *[!0-9A-Za-z.-]* | .*) echo 'Pacote inválido.'; exit 1 ;;
  esac
  mkdir -p "$RAIZ/versoes"
  chmod 700 "$RAIZ"
  travar
  colocar "$tmp/pacote" "$versao"
  AGENTS_YARD_TRAVADO=1 "$RAIZ/versoes/$versao/agents-yard" _aplicar "$versao"
}

principal "$@"
