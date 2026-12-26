#!/usr/bin/env bash
# Gera os pacotes do instalador público (spec passo-15/06). Precisa de um Mac: o runner do Mac usa CGO.
# Uso: bash instalador/empacotar.sh <versão, ex.: 2026.12.26> [destino]
set -euo pipefail
versao=${1:?informe a versão, ex.: 2026.12.26}
[[ $versao =~ ^[0-9]{4}\.[0-9]{1,2}\.[0-9]{1,2}(\.[0-9]+)?$ ]] || { echo 'Versão no formato AAAA.M.D ou AAAA.M.D.N'; exit 1; }
[ "$(uname -s)" = Darwin ] || { echo 'Rode num Mac.'; exit 1; }
FONTE=$(cd "$(dirname "$0")/.." && pwd)
destino=${2:-$FONTE/instalador/saida}
mkdir -p "$destino"
destino=$(cd "$destino" && pwd)
rm -f "$destino"/agents-yard-*.tar.gz "$destino"/{SHA256SUMS,VERSAO,instalar.sh}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$FONTE"

comum=$tmp/comum
mkdir -p "$comum/servidor/apps/web"
echo "$versao" >"$comum/VERSAO"
for par in server:index migrar:migrar-cli conta:conta-cli vapid:push/vapid-cli; do
  bun build --minify --target=bun --outfile="$comum/servidor/${par%%:*}.js" "apps/server/src/${par#*:}.ts" >/dev/null
  # O bun grava em __dirname o caminho das bibliotecas na máquina que gerou.
  FONTE=$FONTE perl -pi -e 's/\Q$ENV{FONTE}\E/\/app/g' "$comum/servidor/${par%%:*}.js"
done
rm -rf apps/web/dist
bun run --cwd apps/web build >/dev/null
cp -R apps/web/dist "$comum/servidor/apps/web/dist"
cp -R packages/db/drizzle "$comum/servidor/drizzle"
rm -f "$comum"/servidor/drizzle/meta/*snapshot*
cp instalador/pacote/{Dockerfile,compose.yml,agents-yard,runner.sh} instalador/publico/LICENCA.md "$comum/"
sed "s/__CLAUDE__/$(tr -d '[:space:]' <deploy/claude-versao)/" instalador/publico/instalar.sh >"$comum/instalar.sh"
bun instalador/licencas.ts >"$comum/LICENCAS-DE-TERCEIROS.txt"

for alvo in mac:darwin:arm64 mac:darwin:amd64 linux:linux:arm64 linux:linux:amd64; do
  IFS=: read -r so goos arq <<<"$alvo"
  pasta=$tmp/$so-$arq
  cp -R "$comum" "$pasta"
  cgo=0 cc=
  if [ "$so" = mac ]; then
    cgo=1
    cc="clang -arch $([ "$arq" = arm64 ] && echo arm64 || echo x86_64) -mmacosx-version-min=13.0"
  fi
  (cd runner && CGO_ENABLED=$cgo GOOS=$goos GOARCH=$arq CC="$cc" CGO_LDFLAGS="-Wl,-w" \
    go build -trimpath -ldflags='-s -w' -o "$pasta/runner" .)
  [ "$so" = linux ] || codesign --force --sign - "$pasta/runner" 2>/dev/null
  chmod 755 "$pasta/runner" "$pasta/agents-yard" "$pasta/runner.sh" "$pasta/instalar.sh"
  # O pacote é público: nada de fonte, source map ou caminho de quem gerou.
  if find "$pasta" \( -name '*.map' -o -name '*.ts' -o -name '*.tsx' -o -name '*.go' -o -name '.env*' \) | grep .; then
    echo 'Arquivo proibido no pacote.'
    exit 1
  fi
  if grep -rlaF -e "$HOME" -e "$FONTE" -e sourceMappingURL=data: "$pasta"; then
    echo 'O pacote contém caminho pessoal ou source map.'
    exit 1
  fi
  COPYFILE_DISABLE=1 tar --no-xattrs --no-mac-metadata -C "$pasta" --uid 0 --gid 0 --uname '' --gname '' -czf "$destino/agents-yard-$so-$arq.tar.gz" .
done
cp "$comum/VERSAO" "$comum/instalar.sh" "$destino/"
(cd "$destino" && shasum -a 256 agents-yard-*.tar.gz >SHA256SUMS)
ls -lh "$destino"
