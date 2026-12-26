# Rodar em casa e atualizar de longe

O Agents Yard roda num notebook Windows, dentro do WSL2, e sai para a internet por um túnel da Cloudflare. Você
publica do Mac: merge na `main`, o CI passa, e o notebook instala sozinho.

```text
Mac ── push ──> GitHub ── CI passou ──> ramo implantacao
                                              ▲ olha a cada minuto (só leitura)
celular / Mac ──> Cloudflare (login) ──túnel──> notebook
```

Nenhuma porta é aberta em casa. Spec: [`specs/passo-15/01-implantacao-remota.md`](specs/passo-15/01-implantacao-remota.md).

## Antes de viajar

Faça com pelo menos dois dias de folga, para o ensaio do passo 6.

### 1. Cloudflare

No painel [Zero Trust](https://one.dash.cloudflare.com):

1. **Networks > Tunnels**: crie um túnel do tipo Cloudflared chamado `agents-yard`. Copie só o token, o texto longo do
   comando de instalação. Não rode o comando.
2. Nesse túnel, adicione dois endereços públicos (*public hostnames*):
   - `yard.seudominio.com` → `HTTP` → `127.0.0.1:3000`
   - `ssh.seudominio.com` → `SSH` → `127.0.0.1:22`
3. **Access > Applications**: crie uma aplicação *self-hosted* para **cada** endereço, com uma regra *Allow* só para o seu
   e-mail. Em `yard`, use sessão de 1 mês.
4. Só se for usar webhooks de rotinas ou o servidor MCP: crie aplicações separadas para `yard.seudominio.com/hooks` e
   `yard.seudominio.com/mcp` com regra *Bypass* para todos. Essas rotas têm segredo próprio.
5. **Notifications** (painel principal): ligue o aviso de saúde do túnel, para receber e-mail se o notebook cair.

Faça o passo 3 antes de ligar o notebook. Sem ele, a tela de login do app fica aberta para a internet.

### 2. Windows

1. Na BIOS, confira se a virtualização está ligada e, se existir a opção, ligue "iniciar ao receber energia".
2. Copie [`deploy/windows/preparar.ps1`](../deploy/windows/preparar.ps1) para o notebook e rode no PowerShell como
   administrador:

   ```powershell
   powershell -ExecutionPolicy Bypass -File preparar.ps1
   ```

3. Na primeira vez ele instala o Ubuntu e pede para rodar de novo. A senha pedida é a da conta do Windows, não o PIN.
4. Em Configurações > Windows Update, instale tudo o que houver e depois pause as atualizações pelo maior prazo.
5. Se o disco usa BitLocker com PIN ao ligar, tire o PIN: ninguém estará lá para digitar.

### 3. Ubuntu, dentro do notebook

Abra o Ubuntu e crie a chave de leitura do repositório:

```bash
ssh-keygen -t ed25519 -N '' -f ~/github
cat ~/github.pub
```

No GitHub, em **Settings > Deploy keys** do repositório, adicione essa chave **sem** marcar escrita. Depois:

```bash
GIT_SSH_COMMAND='ssh -i ~/github' git clone git@github.com:GuilhermeFaglioni/agents-yard.git ~/agents-yard
cd ~/agents-yard
sudo DEPLOY_KEY=$HOME/github bash deploy/instalar.sh
```

O script pergunta:

- o endereço (`yard.seudominio.com`);
- o token do Claude: rode `claude setup-token` no Mac e cole;
- o token do túnel, do passo 1;
- a chave pública do Mac: `cat ~/.ssh/id_ed25519.pub`.

No fim ele mostra o link de cadastro inicial. Abra esse link e crie sua conta. Para recuperar a senha mais tarde,
gere um link no próprio notebook:

```bash
sudo docker compose --env-file /etc/agents-yard/app.env --project-directory /opt/agents-yard \
  -f /opt/agents-yard/atual/docker-compose.yml \
  -f /opt/agents-yard/atual/deploy/compose.producao.yml \
  run --rm -T --no-deps server bun apps/server/src/conta-cli.ts link-senha
```

Se houver mais de uma pessoa cadastrada, repita o comando com o e-mail da conta. Guarde também uma cópia de
`/etc/agents-yard/app.env` no seu gerenciador de senhas: sem a `SECRETS_KEY` dali, as credenciais salvas em Conexões
não abrem.

A instalação precisa de uma versão publicada. Faça antes o merge na `main` ou rode o workflow **Publicar**.

### 4. Aviso de publicação por e-mail (recomendado)

Faz o GitHub conferir se a versão entrou no ar e avisar se não entrou.

1. No Zero Trust, em **Access > Service Auth**, crie um token de serviço. Na aplicação `yard`, adicione uma regra
   *Service Auth* com ele.
2. No GitHub, em **Settings > Secrets and variables > Actions**:
   - variável `YARD_URL`: `https://yard.seudominio.com`
   - segredos `CF_ACCESS_CLIENT_ID` e `CF_ACCESS_CLIENT_SECRET`

### 5. SSH de emergência, no Mac

Instale o `cloudflared` (`brew install cloudflared`) e acrescente ao `~/.ssh/config`, trocando o usuário:

```text
Host yard
  HostName ssh.seudominio.com
  User seu-usuario-do-ubuntu
  ProxyCommand cloudflared access ssh --hostname %h
```

Depois disso, `ssh yard` abre o Ubuntu de qualquer lugar, mesmo com o app fora do ar.

### 6. Ensaio, sem tocar no notebook

- [ ] Reinicie o Windows e **não entre na conta**. Em até 5 minutos o app deve abrir pelo celular, no 4G.
- [ ] Desligue segurando o botão, ligue e repita o teste.
- [ ] Desligue o roteador por 5 minutos. O app volta sozinho.
- [ ] Peça algo real a um agente e aprove pelo celular.
- [ ] Publique uma mudança pequena do Mac e veja entrar.
- [ ] Entre por `ssh yard`.

Se o app não voltar antes do login no Windows, ligue o login automático da conta com o
[Autologon](https://learn.microsoft.com/sysinternals/downloads/autologon) da Microsoft e repita o ensaio.

## Durante a viagem

**Publicar:** faça merge (ou push) na `main`. O CI leva cerca de 9 minutos e a instalação, poucos minutos. O app fica
fora do ar só no fim, durante a troca. Se houver agente trabalhando, a troca espera até 10 minutos.

**Ver a versão no ar:** abra `https://yard.seudominio.com/api/health`.

**Publicar sem esperar o CI, ou voltar versão:** no GitHub (funciona no app do celular), **Actions > Publicar > Run
workflow**, com a branch ou o commit. Voltar versão não desfaz migrações: a versão antiga roda sobre o banco novo. Se
isso não servir, prefira publicar uma correção.

**Se uma versão falhar**, o notebook volta sozinho para a anterior, com os dados de antes, e não insiste. Corrija e
publique de novo.

**Atualizar o Claude Code:** mude o número em `deploy/claude-versao` e publique.

Pelo SSH:

```bash
journalctl -u agents-yard-atualizar -n 100     # última publicação
journalctl -fu agents-yard-runner              # agentes
sudo docker logs --tail 100 -f agents-yard-server-1
sudo /opt/agents-yard/bin/atualizar --forcar   # repete a publicação atual
```

## Trocar o provedor de IA

Em **Configurações → Modelos de IA** o dono cadastra provedores (API da Anthropic, outra assinatura do Claude, DeepSeek,
OpenRouter, Jev ou um endereço compatível) e escolhe quem usa cada um: os agentes e as decisões entre eles. Sem
cadastro, os agentes seguem com o token do Claude informado na instalação.

- Um provedor na rede local (Ollama, por exemplo) só é aceito com `MCP_ALLOW_PRIVATE_NETWORK=1` em
  `/etc/agents-yard/app.env`. A opção também libera a rede local para as conexões MCP.
- O custo dos turnos em provedor compatível não entra em Custos nem nos orçamentos.

## Cópias

O banco é copiado todo dia às 4h30 (guarda 14) e antes de cada publicação (guarda 10), em `/opt/agents-yard/backups`.
As cópias ficam **no próprio notebook**. Para trazer uma para o Mac:

```bash
ssh -t yard 'sudo sh -c "install -m 644 \$(ls -t /opt/agents-yard/backups/*.dump | head -1) /tmp/yard.dump"'
scp yard:/tmp/yard.dump . && ssh yard 'sudo rm /tmp/yard.dump'
```

Os arquivos criados pelos agentes ficam em `/var/lib/agents-yard` e não entram nessas cópias.

## Limites conhecidos

- Se o notebook desligar e não voltar, só alguém em casa resolve. Deixe uma pessoa avisada de como ligar.
- O isolamento por agente (GUI-15) está desligado. Os agentes rodam num usuário sem acesso a segredos, ao Docker e aos
  arquivos do Windows, mas dividem esse usuário entre si.
- A tela do computador (desktop do agente) só existe no macOS. O navegador do agente precisa ser instalado uma vez:
  `sudo -u yard env HOME=/home/yard RUNNER_HOME=/var/lib/agents-yard /opt/agents-yard/atual/bin/agents-yard-runner browser-install`.
