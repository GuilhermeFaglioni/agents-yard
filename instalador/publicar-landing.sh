#!/usr/bin/env bash
# Põe a landing e os pacotes já gerados na branch `landing`, que o Coolify publica (spec passo-15/06, R11).
# Uso: bash instalador/publicar-landing.sh <versão> [--enviar]
# Sem --enviar, prepara e confere em instalador/saida/landing e não publica nada.
set -euo pipefail
versao=${1:?informe a versão, ex.: 2026.12.27}
enviar=${2:-}
FONTE=$(cd "$(dirname "$0")/.." && pwd)
saida=${AGENTS_YARD_SAIDA:-$FONTE/instalador/saida}
origem=${AGENTS_YARD_ORIGEM:-$(git -C "$FONTE" remote get-url origin)}
[ "$(cat "$saida/VERSAO" 2>/dev/null)" = "$versao" ] || { echo "Gere antes: bash instalador/empacotar.sh $versao"; exit 1; }
pacotes=(agents-yard-{mac,linux}-{arm64,amd64}.tar.gz)
for p in "${pacotes[@]}"; do
  esperada=$(awk -v p="$p" '$2 == p { print $1 }' "$saida/SHA256SUMS")
  if [ -z "$esperada" ] || [ "$(shasum -a 256 "$saida/$p" 2>/dev/null | cut -d' ' -f1)" != "$esperada" ]; then
    echo "$p não confere com SHA256SUMS."
    exit 1
  fi
done

copia=$saida/landing
rm -rf "$copia"
git clone -q --depth 1 --single-branch --branch landing "$origem" "$copia"
site=$FONTE/design/landing/site
[ -s "$site/index.html" ] || { echo 'Gere antes a landing: bun design/landing/build.ts'; exit 1; }
find "$copia" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$site/." "$copia/"
mkdir "$copia/instalar"
for p in "${pacotes[@]}" SHA256SUMS VERSAO instalar.sh; do cp "$saida/$p" "$copia/instalar/"; done
cd "$FONTE/instalador/publico"
cp pagina.html "$copia/instalar/index.html"
cp "$FONTE/apps/web/public/logo.png" "$copia/instalar/"
# .txt porque o servidor não tem tipo para .md; a marca UTF-8 no começo, porque ele não informa a codificação.
for par in INSTALAR LICENCA; do { printf '\357\273\277'; cat "$par.md"; } >"$copia/instalar/$par.txt"; done
cp "$FONTE/apps/web/public/fonts/atkinson-hyperlegible-next-latin.woff2" "$copia/instalar/fonte.woff2"

cd "$copia"
git add -A
if git diff --cached --quiet; then
  echo 'Nada mudou.'
  exit 0
fi
git diff --cached --stat | cat
git commit -qm "feat: instalador $versao na landing"
if [ "$enviar" = --enviar ]; then
  git push -q origin HEAD:landing
  echo 'Enviado. O Coolify publica em seguida.'
else
  echo "Preparado em $copia. Nada foi enviado."
fi
