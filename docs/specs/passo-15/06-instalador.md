# Passo 15 · 06 — Instalador por link, sem acesso ao código

## Objetivo

Uma pessoa cola uma frase com um link no Claude Code (ou em outro agente de terminal) e termina com o Agents Yard
rodando no próprio computador, sem acesso ao repositório. Também dá para instalar sem IA, com um comando.

> Instale o alpha do Agents Yard no meu computador seguindo as instruções de
> https://agentsyard.faglionidev.com/instalar/INSTALAR.txt

## Decisões

- **Tudo sai pela landing** (decisão do dono, 27/12/2026; antes seria um repositório público): a pasta `/instalar/` de
  `agentsyard.faglionidev.com` tem a página, `INSTALAR.txt`, `instalar.sh`, a licença, `SHA256SUMS` e os quatro pacotes.
  O conteúdo nasce em `instalador/publico/`; `instalador/publicar-landing.sh` grava na branch `landing`, que o Coolify
  publica. Nada fica público no GitHub.
- **O pacote tem o servidor minificado, a web já gerada, as migrações, o runner compilado e o comando.** Sem
  *source map*, sem fonte TypeScript ou Go, sem caminho da máquina que gerou. Minificado não é secreto: parte da
  lógica pode ser extraída, e o dono aceitou isso.
- **Licença:** uso liberado, inclusive no trabalho; revenda e redistribuição proibidas. Os avisos das bibliotecas de
  terceiros vão no pacote.
- **Sem registro de imagens próprio.** O computador monta a imagem do servidor a partir do pacote, sobre a imagem
  oficial do Bun fixada por digest. Nada do pacote é montado por pasta, então funciona com Docker Desktop, OrbStack e
  Docker do Linux.
- **Runner fora do container**, com o usuário da pessoa, para usar o Claude Code que ela já tem. Serviço `launchd` no
  Mac e `systemd --user` no Linux e no WSL.
- **Tudo em `~/agents-yard`** (pasta visível: o Docker instalado por snap não lê pasta oculta). O comando fica em
  `~/.local/bin/agents-yard`.
- **Só neste computador:** o servidor escuta em `127.0.0.1`, na primeira porta livre a partir de 3210. Publicar na
  internet é um passo à parte (`agents-yard endereco https://…`), com o túnel por conta da pessoa.
- **WhatsApp já ligado:** a imagem oficial do whatsmiau é baixada pela pessoa e a tela pede só o pareamento. Falha
  nele não impede a instalação. `AGENTS_YARD_SEM_WHATSAPP=1` desliga.
- **A conta é criada na tela** (spec 05). O instalador nunca pede nem gera senha de pessoa.
- **Atualização é manual** (`agents-yard atualizar`): copia o banco, migra, troca e volta sozinha se falhar.

- **Segredos longe dos agentes:** os agentes rodam com o usuário da pessoa. `RUNNER_DENY_READ` põe `config/` e
  `copias/` nas negações do sandbox (Bash) e em `permissions.deny` (Read, Grep e Glob, que não obedecem ao sandbox), e o nome `.env*` já é negado pela política do servidor às outras ferramentas.

## Fora de escopo

Windows sem WSL, instalação sem Docker, atualização automática, assinatura da Apple, vários espaços por computador.

## Requisitos

- R1 (pacote): `instalador/empacotar.sh <versão>` gera quatro pacotes (`mac` e `linux`, `arm64` e `amd64`) e
  `SHA256SUMS`; recusa a geração se achar source map, fonte, ou o caminho pessoal de quem gerou.
- R2 (instalar): `instalar.sh` confere sistema, Docker, Compose, Claude Code e utilitários **antes de mudar
  qualquer coisa**; lista de uma vez tudo o que falta e sai com 2. Não instala programa nem usa `sudo`.
- R3 (instalar): baixa por HTTPS, confere o SHA-256, e só então extrai. Soma errada ou ausente para tudo.
- R4 (instalar): gera os segredos em `config/.env` (0600), monta a imagem, sobe o banco, migra, sobe o servidor,
  espera `/api/health` com a versão certa, liga o runner e abre o cadastro no navegador. O link com o código só é
  escrito num terminal, nunca na saída lida por uma ferramenta de IA. Rodar de novo conserta ou atualiza sem trocar
  segredos nem perder dados, e troca os arquivos da mesma versão pelos conferidos.
- R5 (runner): espera o cadastro terminar antes de conectar, para o Yardie ficar disponível em segundos.
- R6 (comando): `status`, `abrir`, `iniciar`, `parar`, `logs`, `atualizar`, `nova-senha`, `endereco`, `navegador`, `whatsapp`,
  `desinstalar`. `desinstalar` preserva os dados; apagar tudo exige `--apagar-dados` e digitar `apagar`.
- R7 (atualizar): copia o banco antes de migrar; falha depois disso e antes de o servidor novo responder volta a
  versão e o banco e religa o runner. Com o servidor novo no ar não há mais volta, para não apagar o que a pessoa já
  gravou: se o runner não ligar, avisa e sai com 1. Interrupção (queda de energia) é desfeita na próxima execução,
  banco e versão juntos. O banco trocado numa volta fica em `copias/descartado-*`. Guarda as 5 últimas cópias e a versão anterior. Duas execuções ao mesmo tempo: a segunda
  recusa.
- R8 (`INSTALAR.md`): diz ao agente para conferir a máquina, explicar e pedir permissão antes de instalar programas,
  ler o script antes de rodar, nunca pedir senha ou token no chat, e como testar e resolver as falhas comuns.
- R9 (web): a tela "O WhatsApp ainda não está ligado" explica como ligar pelo comando.
- R12 (alpha): landing, página `/instalar/`, `INSTALAR.txt` e a primeira linha do `instalar.sh` dizem que a versão é alpha e
  o que isso significa. A landing só promete o que existe: sem nuvem, sem publicar no Instagram, sem lista de espera (o
  formulário no ar não guardava ninguém).
- R11 (landing): a página `/instalar/` mostra os requisitos, a frase com botão de copiar e o comando sem IA, em PT-BR e
  EN-US; a landing leva a ela. `publicar-landing.sh <versão>` recusa pacote que não confere com `SHA256SUMS`, com
  outra versão ou sem os quatro arquivos, grava a landing de `design/landing/site` e a pasta `instalar/`, e só envia com `--enviar`.
- R10: os scripts rodam no bash 3.2 do macOS.

## Critérios de aceite

- A1. O pacote tem só os arquivos esperados e nenhum caminho pessoal, source map ou fonte. (R1)
- A2. Requisitos ausentes: lista completa, saída 2, nada criado. (R2)
- A3. Pacote adulterado ou sem soma não é extraído. (R3)
- A4. Instalação limpa em Mac e em Linux: página, cadastro, login e runner conectado. (R4, R5)
- A5. Rodar de novo mantém `config/.env` e os dados. (R4)
- A6. Atualização boa mantém os dados; versão que não sobe e migração que falha voltam à anterior, com o banco de
  antes. (R7)
- A7. Reiniciar a máquina Linux traz tudo de volta. (R4)
- A8. `parar`, `iniciar`, `status`, `nova-senha`, `desinstalar` e reinstalar com os dados preservados. (R6)
- A9. Todos os scripts passam em `bash -n` com o bash 3.2. (R10)
- A10. `publicar-landing.sh` numa cópia da branch: a branch fica igual a `site` mais `instalar/`, repetir não gera commit,
  pacote adulterado é recusado e sem `--enviar` nada sai. (R11)
- A11. Do ar: a soma de cada pacote baixado confere e `instalar.sh --conferir` roda. (R3, R11)

## Pontos de teste

`instalador/instalador.test.ts` roda os scripts com Docker, Claude, `curl` e gerenciador de serviços falsos (A1 a A3,
A5, A6, A8, A9). A4 a A8 de verdade, à mão, neste Mac e numa máquina Ubuntu limpa.
