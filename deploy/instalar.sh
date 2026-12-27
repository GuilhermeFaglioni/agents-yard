#!/usr/bin/env bash
# Prepara o Ubuntu (WSL2 ou máquina própria) para rodar o Agents Yard. Pode rodar de novo: não troca segredos.
# Uso, dentro do repositório clonado: sudo bash deploy/instalar.sh
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo 'Rode com sudo.'; exit 1; }
[ "$(ps -p 1 -o comm=)" = systemd ] || { echo 'O systemd não está ligado. No WSL, rode antes o deploy/windows/preparar.ps1.'; exit 1; }
FONTE=$(cd "$(dirname "$0")/.." && pwd)
RAIZ=/opt/agents-yard
ETC=/etc/agents-yard
DONO=${SUDO_USER:-root}
perguntar() { # perguntar <variável> <texto> [oculto]
  [ -z "${!1+x}" ] || return 0
  if [ "${3:-}" = oculto ]; then read -rsp "$2: " "$1"; echo; else read -rp "$2: " "$1"; fi
}

echo '== pacotes'
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates openssh-server docker.io docker-compose-v2 docker-buildx \
  bubblewrap socat ripgrep nodejs npm python3 python3-venv build-essential jq unzip poppler-utils >/dev/null
if ! command -v cloudflared >/dev/null; then
  install -d -m 755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    >/etc/apt/sources.list.d/cloudflared.list
  apt-get update -qq
  apt-get install -y -qq cloudflared >/dev/null
fi
systemctl enable --now docker >/dev/null 2>&1

echo '== usuário dos agentes e pastas'
id yard >/dev/null 2>&1 || useradd --create-home --shell /bin/bash yard
chmod 700 /home/yard
[ "$DONO" = root ] || chmod 700 "$(getent passwd "$DONO" | cut -d: -f6)"
install -d -m 755 "$RAIZ" "$RAIZ/bin" "$RAIZ/releases" "$RAIZ/estado"
install -d -m 700 "$RAIZ/backups" "$ETC"
install -d -m 700 -o yard -g yard /var/lib/agents-yard

echo '== configuração'
umask 077
if [ ! -f "$ETC/app.env" ]; then
  perguntar DOMINIO 'Endereço da plataforma, sem https (ex.: yard.seudominio.com)'
  [[ $DOMINIO =~ ^[A-Za-z0-9.-]+$ ]] || { echo 'Endereço inválido.'; exit 1; }
  cat >"$ETC/app.env.novo" <<CONF
NODE_ENV=production
PORT=3000
POSTGRES_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
BETTER_AUTH_URL=https://$DOMINIO
SETUP_CODE=$(openssl rand -hex 32)
SECRETS_KEY=$(openssl rand -base64 32)
RUNNER_TOKEN=$(openssl rand -hex 32)
WORKER_CONCURRENCY=2
TRUSTED_PROXY=172.30.77.1
CONF
  mv "$ETC/app.env.novo" "$ETC/app.env"
fi
if ! grep -qE '^SETUP_CODE=.{24,}$' "$ETC/app.env"; then
  sed -i '/^SETUP_CODE=/d' "$ETC/app.env"
  echo "SETUP_CODE=$(openssl rand -hex 32)" >>"$ETC/app.env"
fi
if [ ! -f "$ETC/runner.env" ]; then
  perguntar CLAUDE_TOKEN 'Token do Claude (no Mac: claude setup-token)' oculto
  { grep '^RUNNER_TOKEN=' "$ETC/app.env"; echo "CLAUDE_CODE_OAUTH_TOKEN=$CLAUDE_TOKEN"; } >"$ETC/runner.env"
fi
if [ ! -f "$ETC/tunel.env" ]; then
  perguntar TUNEL_TOKEN 'Token do túnel da Cloudflare' oculto
  echo "TUNNEL_TOKEN=$TUNEL_TOKEN" >"$ETC/tunel.env"
fi

echo '== acesso de emergência por SSH (só pelo túnel, só com chave)'
if [ "$DONO" != root ]; then
  casa=$(getent passwd "$DONO" | cut -d: -f6)
  if [ ! -s "$casa/.ssh/authorized_keys" ]; then
    perguntar CHAVE_SSH 'Chave pública do seu Mac (cat ~/.ssh/id_ed25519.pub)'
    install -d -m 700 -o "$DONO" -g "$(id -gn "$DONO")" "$casa/.ssh"
    echo "$CHAVE_SSH" | install -m 600 -o "$DONO" -g "$(id -gn "$DONO")" /dev/stdin "$casa/.ssh/authorized_keys"
  fi
fi
cat >/etc/ssh/sshd_config.d/00-agents-yard.conf <<'CONF'
ListenAddress 127.0.0.1
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
CONF
install -d -m 755 /run/sshd
sshd -t
systemctl disable --now ssh.socket >/dev/null 2>&1 || true
systemctl enable ssh.service >/dev/null 2>&1
systemctl restart ssh.service

echo '== chave de leitura do repositório'
if [ ! -d "$RAIZ/repo.git" ]; then
  URL=${REPO_URL:-$(git -c safe.directory='*' -C "$FONTE" remote get-url origin)}
  if [ -n "${DEPLOY_KEY:-}" ]; then install -m 600 "$DEPLOY_KEY" "$ETC/github"; fi
  [ ! -f "$ETC/github" ] || export GIT_SSH_COMMAND="ssh -i $ETC/github -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$ETC/known_hosts"
  git clone --quiet --mirror "$URL" "$RAIZ/repo.git"
  [ ! -f "$ETC/github" ] || git -C "$RAIZ/repo.git" config core.sshCommand "$GIT_SSH_COMMAND"
fi

umask 022
install -m 755 "$FONTE/deploy/atualizar" "$RAIZ/bin/atualizar"
install -m 644 "$FONTE"/deploy/systemd/* /etc/systemd/system/
systemctl daemon-reload
systemctl enable agents-yard-runner >/dev/null 2>&1
systemctl enable --now agents-yard-tunel >/dev/null 2>&1

echo '== primeira versão (demora alguns minutos)'
"$RAIZ/bin/atualizar" --forcar || true
if [ ! -e "$RAIZ/atual" ]; then
  systemctl enable --now agents-yard-atualizar.timer
  echo 'A máquina está pronta, mas ainda sem versão no ar. Se já publicou pelo GitHub, ela tenta de novo sozinha.'
  echo 'Acompanhe com: journalctl -fu agents-yard-atualizar. Quando entrar, rode este script de novo.'
  exit 1
fi

if ! grep -q '^VAPID_PUBLIC_KEY=' "$ETC/app.env"; then
  echo '== notificações no celular'
  versao=$(basename "$(readlink "$RAIZ/atual")")
  source "$RAIZ/atual/deploy/comum.sh"
  dominio=$(sed -n 's/^BETTER_AUTH_URL=//p' "$ETC/app.env" | head -n1)
  dominio=${dominio#*://}
  dominio=${dominio%%/*}
  chaves=$(compose "$versao" run --rm -T --no-deps server bun apps/server/src/push/vapid-cli.ts </dev/null | grep -E '^VAPID_(PUBLIC|PRIVATE)_KEY=')
  printf '%s\nVAPID_SUBJECT=mailto:admin@%s\n' "$chaves" "$dominio" >>"$ETC/app.env"
  compose "$versao" up -d --wait server
fi
echo
echo "Pronto: $(sed -n 's/^BETTER_AUTH_URL=//p' "$ETC/app.env")"
setup_url=$(sed -n 's/^BETTER_AUTH_URL=//p' "$ETC/app.env" | head -n1)
setup_code=$(sed -n 's/^SETUP_CODE=//p' "$ETC/app.env" | tail -n1)
echo "Cadastro: ${setup_url%/}/setup#code=$setup_code"
