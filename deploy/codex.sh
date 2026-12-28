#!/usr/bin/env bash
# Baixa o Codex na versão de deploy/codex-versao, confere a soma e o liga em <versão>/bin/codex: ao voltar de versão, o
# Codex volta junto. Uso: codex.sh <pasta da versão> <pasta dos Codex>
set -Eeuo pipefail
versao_dir=$1
codex_dir=$2
versao=$(head -1 "$versao_dir/deploy/codex-versao" | tr -d '[:space:]')
arquitetura=$(uname -m)
[ "$arquitetura" != arm64 ] || arquitetura=aarch64
soma=$(awk -v a="$arquitetura" '$1 == a { print $2 }' "$versao_dir/deploy/codex-versao")
[ -n "$versao" ] && [ -n "$soma" ] || { echo "Codex sem soma para $arquitetura" >&2; exit 1; }
destino="$codex_dir/$versao"
if [ ! -x "$destino/bin/codex" ]; then
  temporario=$(mktemp -d "${TMPDIR:-/tmp}/codex.XXXXXX")
  trap 'rm -rf "$temporario"' EXIT
  curl -fsSL --retry 3 --connect-timeout 20 --max-time 900 -o "$temporario/codex.tgz" \
    "${CODEX_ORIGEM:-https://github.com/openai/codex/releases/download}/rust-v$versao/codex-package-$arquitetura-unknown-linux-musl.tar.gz"
  echo "$soma  $temporario/codex.tgz" | sha256sum -c --quiet -
  mkdir -p "$codex_dir"
  rm -rf "$destino.novo"
  mkdir "$destino.novo"
  tar xzf "$temporario/codex.tgz" -C "$destino.novo" --no-same-owner --exclude 'codex-resources/voice*'
  rm -rf "$destino"
  mv "$destino.novo" "$destino"
fi
mkdir -p "$versao_dir/bin"
ln -sfn "$destino/bin/codex" "$versao_dir/bin/codex"
