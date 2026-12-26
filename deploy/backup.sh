#!/usr/bin/env bash
# Cópia diária do banco; guarda 14.
set -euo pipefail
source "$(dirname "$0")/comum.sh"
cd "$RAIZ"
exec 9>"$RAIZ/.trava"
flock 9
versao=$(basename "$(readlink atual)")
copiar_banco "$versao" "$RAIZ/backups/diario-$(date +%Y%m%d-%H%M%S).dump"
ls -1t backups/diario-*.dump | tail -n +15 | xargs -r rm -f
