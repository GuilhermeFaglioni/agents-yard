# Instalar o Agents Yard (alpha): instruções para o agente de IA

Você está ajudando uma pessoa a instalar o Agents Yard no computador dela. Ela pode não ser técnica: explique em
linguagem simples, no idioma dela, e diga o que vai fazer antes de cada etapa.

**Antes de começar, avise que esta é uma versão alpha, de teste:** pode falhar, mudar sem aviso ou parar depois de uma
atualização. Convém manter cópia do que importa. A conexão com o WhatsApp não é oficial, e o WhatsApp pode restringir o
número: melhor testar com um que não seja o principal. Só siga se a pessoa quiser continuar.

## Regras

- **Peça permissão antes de instalar qualquer programa** (Docker, Claude Code, pacotes do sistema) ou mudar uma
  configuração do sistema. Diga o que é e por que precisa.
- **Nunca peça senha, token ou chave no chat.** A senha do Agents Yard é criada pela pessoa, no navegador. Comando que
  pede a senha do computador (`sudo`) é a própria pessoa que roda, no terminal dela.
- Não leia nem mostre os arquivos da pasta `~/agents-yard/config`: eles guardam segredos.
- Não apague `~/agents-yard` nem volumes do Docker para "tentar de novo". Rodar o instalador outra vez é seguro e
  mantém os dados.
- Se um passo falhar de um jeito que não está aqui, mostre o erro e pergunte. Não contorne a conferência do SHA-256.

## 1. Baixar e ler o instalador

```bash
curl -fsSL https://agentsyard.faglionidev.com/instalar/instalar.sh -o /tmp/instalar-agents-yard.sh
```

Leia o arquivo antes de rodar e resuma para a pessoa: ele não usa `sudo`, não instala outros programas e grava só em
`~/agents-yard`, no Docker, no comando `~/.local/bin/agents-yard` e no serviço que liga os agentes com o computador.

No Windows, tudo roda **dentro do WSL**. Se você está no PowerShell ou no Git Bash, ajude a pessoa a instalar o WSL
(`wsl --install`, que pede reinício) e continue de um terminal do Ubuntu, com o Claude Code instalado lá dentro.

## 2. Conferir o computador

```bash
bash /tmp/instalar-agents-yard.sh --conferir
```

Saída `0`: pode seguir. Saída `2`: ele lista tudo o que falta e não mudou nada. Resolva cada item, com permissão:

| Falta                | Como resolver                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Docker no Mac        | OrbStack (`brew install orbstack`, ou https://orbstack.dev) ou Docker Desktop. Abra uma vez e espere iniciar.    |
| Docker no WSL        | Docker Desktop no Windows, com a integração da distribuição ligada em Settings → Resources → WSL integration.    |
| Docker no Linux      | https://docs.docker.com/engine/install e depois `sudo usermod -aG docker $USER`; saia da sessão e entre de novo. |
| Docker não respondeu | Abra o aplicativo do Docker e espere. No Linux: `sudo systemctl enable --now docker`.                            |
| Claude Code          | https://claude.com/claude-code. Se estiver antigo: `claude update`.                                              |
| systemd no WSL       | Em `/etc/wsl.conf`, seção `[boot]`, linha `systemd=true`; depois `wsl --shutdown` no PowerShell e abra de novo.  |
| bubblewrap e socat   | `sudo apt install bubblewrap socat` (ou o equivalente da distribuição).                                          |
| bubblewrap não isola | Veja "bubblewrap" abaixo.                                                                                        |

Confirme também que o Claude Code tem login: `claude auth status`. Sem login, a pessoa roda `claude` e entra com a
conta dela. Quem prefere usar chave de API pode cadastrá-la depois, em Configurações → Modelos de IA.

Para usar também a assinatura do ChatGPT (opcional), o computador precisa do Codex 0.179.0:
`curl -fsSL https://chatgpt.com/codex/install.sh | sh -s -- --release 0.179.0` (o do npm não serve). Depois, reinicie o Agents Yard e conecte a conta em
Configurações → Modelos de IA.

## 3. Instalar

```bash
bash /tmp/instalar-agents-yard.sh
```

A primeira vez baixa cerca de 1,5 GB e leva de 3 a 15 minutos, conforme a internet. Se a sua ferramenta tem limite de
tempo por comando, rode em segundo plano e acompanhe.

## 4. Criar a conta

O instalador abre o cadastro no navegador, para **a pessoa** preencher nome, e-mail e senha. Se não abrir, peça para ela
rodar no terminal dela, fora desta conversa: `~/.local/bin/agents-yard abrir`.

O link do cadastro tem um código que dá direito de criar a conta: não tente obtê-lo nem copie o link para a conversa. Ele
deixa de valer quando a conta é criada. O mesmo vale para `agents-yard nova-senha`, que é a pessoa quem roda.

## 5. Conferir

Depois do cadastro, espere uns 10 segundos:

```bash
~/.local/bin/agents-yard status
```

O esperado é `Servidor: no ar` e `Agentes: conectados`. Peça à pessoa para mandar um "oi" ao Yardie no canal **geral**.

Conte também:

- o WhatsApp já está ligado; se quiser usar, é só parear o número na tela WhatsApp;
- para os agentes navegarem na internet: `agents-yard navegador` (baixa cerca de 200 MB);
- no Mac e no Windows, deixe o Docker abrir junto com o computador, senão o Agents Yard não sobe sozinho;
- para atualizar: `agents-yard atualizar`. Para ver os outros comandos: `agents-yard ajuda`.

## Se algo falhar

- **"Falhou em: montando a imagem" ou "subindo o banco"**: quase sempre internet ou Docker fechado. Rode de novo.
- **"Falhou em: subindo o servidor"**: o motivo aparece logo acima. `agents-yard logs` mostra mais.
- **"os agentes não ligaram"**: a versão nova já está no ar e nada se perdeu. Rode `agents-yard iniciar`.
- **`Agentes: desconectados`**: veja `agents-yard logs runner`. Se o Claude Code foi instalado ou mudou de lugar depois,
  rode `agents-yard iniciar`.
- **O agente responde com erro de login**: a pessoa roda `claude`, entra na conta e depois `agents-yard iniciar`.
- **bubblewrap no Ubuntu 24.04 ou mais novo**: o sistema bloqueia o isolamento que protege o computador dos comandos
  dos agentes. Com permissão da pessoa, libere só para o bubblewrap:

  ```bash
  sudo tee /etc/apparmor.d/bwrap >/dev/null <<'PERFIL'
  abi <abi/4.0>,
  include <tunables/global>
  profile bwrap /usr/bin/bwrap flags=(unconfined) {
    userns,
    include if exists <local/bwrap>
  }
  PERFIL
  sudo systemctl reload apparmor
  ```

- **Publicar na internet**: opcional, só depois de criar a conta. Precisa de um túnel (por exemplo, o da Cloudflare)
  apontando para o endereço local, de preferência com uma tela de acesso na frente. Depois:
  `agents-yard endereco https://seu-endereco.com`. Explique que qualquer pessoa com o endereço verá a tela de login.
