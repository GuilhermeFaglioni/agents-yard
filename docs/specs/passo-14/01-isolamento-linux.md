# Passo 14 · 01 — Isolamento no Linux: usuário por agente e cgroups (GUI-15)

## Objetivo

Hoje todos os agentes rodam com o mesmo usuário do sistema que o runner. A única barreira entre eles é o
sandbox do Claude Code (`denyRead`), que o próprio agente pode pedir para desligar
(`allowUnsandboxedCommands`) e que não limita CPU, memória nem processos. Com ~10 agentes na mesma
máquina, isso não basta.

Critério de pronto da issue: **dois agentes na mesma máquina não leem os arquivos um do outro e um
agente descontrolado não derruba a máquina.**

## Decisões

- Modo opcional, ligado por `RUNNER_ISOLATION=linux`. Desligado (padrão) o runner se comporta como hoje,
  então macOS e instalações de desenvolvimento não mudam.
- "Usuário por agente" é um **uid/gid numérico dedicado**, sem entrada em `/etc/passwd`. Assim o runner
  não depende de `useradd` nem altera arquivos do sistema. Cada organização tem também um **gid de
  organização**, usado nas pastas compartilhadas (time e tarefa).
- Os ids saem de uma faixa própria (padrão a partir de 200000, `RUNNER_ISOLATION_ID_BASE`) e ficam
  gravados em `<RUNNER_HOME>/isolation/ids.json`, para o mesmo agente ter sempre o mesmo uid.
- Recursos por **cgroup v2**: um cgroup por agente com os limites e, dentro dele, um cgroup folha por
  turno. O processo do Claude nasce direto na folha (`CLONE_INTO_CGROUP`, via `SysProcAttr.CgroupFD`),
  então nenhum filho escapa entre o `fork` e a entrada no cgroup. No fim do turno o runner escreve em
  `cgroup.kill`, o que mata também processos que fugiram do grupo de processos (`setsid`, daemons).
- Falha fechada: com o modo ligado, se o runner não é root, se o cgroup v2 não existe ou se preparar o
  isolamento de um turno falha, o turno (ou a partida do runner) falha com mensagem clara. Nunca roda
  sem isolamento em silêncio.
- Escape explícito para containers sem cgroup v2: `RUNNER_ISOLATION_CGROUPS=off` mantém o usuário por
  agente e desliga só os limites, com aviso no log.
- O sandbox do Claude Code continua ligado. O isolamento do sistema é a camada de baixo, não substitui.
- Autenticação: o agente roda com `HOME` próprio e não enxerga o `~/.claude` do runner. Com o modo ligado,
  a chave precisa vir por variável (`ANTHROPIC_API_KEY` ou `CLAUDE_CODE_OAUTH_TOKEN`); sem ela o runner
  avisa na partida.

## Requisitos

- R1. Config: `RUNNER_ISOLATION` aceita vazio/`off` (desligado) e `linux`. Outro valor é erro de partida.
  Limites por agente: `RUNNER_AGENT_MEMORY_MAX` (padrão `2G`), `RUNNER_AGENT_PIDS_MAX` (padrão `512`),
  `RUNNER_AGENT_CPU_MAX` (padrão `200000 100000`, duas CPUs). Valores são validados.
- R2. Identidades: uid por agente (chave org+agente) e gid por organização, estáveis entre reinícios,
  sem colisão entre si, alocados em sequência a partir da base e persistidos com escrita atômica.
- R3. Credenciais do processo: o Claude roda com o uid/gid do agente e com o gid da organização como
  grupo suplementar. Nada roda como root além do runner e do broker de CLIs.
- R4. Pastas:
  - pasta privada do agente (e a cópia do verify, e as skills privadas do turno): dono uid do agente,
    `0700` nas pastas;
  - pastas compartilhadas da organização (time, tarefa): dono root, grupo da organização, `2770`;
  - caminho até elas (`RUNNER_HOME`, `orgs`, `orgs/<org>`, `agents`, `teams`, `run`): `0711`, só
    travessia, sem listagem;
  - `HOME` do agente em `<RUNNER_HOME>/isolation/homes/<uid>`, `0700`, com `tmp/` próprio (`TMPDIR`).
- R5. Arquivos do turno que o Claude precisa ler (prompt de sistema, settings do sandbox, config do MCP,
  pasta e socket do broker de CLIs) passam para o uid do agente antes de iniciar o processo.
- R6. cgroups: o runner cria (ou reaproveita) a raiz, liga `+cpu +memory +pids`, cria
  `agents/a-<uid>` com `memory.max`, `pids.max` e `cpu.max`, e uma folha `t-<n>` por turno. Se o próprio
  runner ocupa a raiz (regra "sem processos internos" do v2), ele se move para `runner/` antes.
- R7. Fim do turno: `cgroup.kill` na folha (ou SIGKILL para cada pid de `cgroup.procs` em kernels sem
  `cgroup.kill`), espera esvaziar e remove a folha. Turnos simultâneos do mesmo agente não se matam.
- R8. Partida: com o modo ligado, o runner exige root e cgroup v2 (salvo R1/escape) e registra no log o
  modo e os limites.

## Fora de escopo (próximas fatias)

- ACL padrão nas pastas compartilhadas para que um colega possa **editar** arquivos criados por outro
  (hoje o grupo lê; escrita depende do modo com que a ferramenta cria o arquivo).
- Limite de disco por agente (quota) e de rede por agente.
- Navegador e área de trabalho do agente (processos do Playwright e do desktop continuam como root).
- Broker de CLIs (`cli_wrapper`) roda os binários do host como root, como hoje.
- Interface web mostrando o modo de isolamento do runner.

## Seams

- `isolation.go`: `loadIsolationConfig(env)`, `identityStore` (alocação), `cgroupManager` com raiz
  injetável (testes usam uma pasta comum no lugar de `/sys/fs/cgroup`).
- `isolation_linux.go`: `applyIsolation(cmd, turnIsolation)` monta `SysProcAttr`.
- Executor: `runTurn…` com `RUNNER_ISOLATION=linux` e um `CLAUDE_BIN` falso (shell script).

## Critérios de aceite

- A1. Config: padrão desligado; `linux` liga com os limites padrão; valor inválido de modo ou de limite
  é erro. (R1)
- A2. Identidades estáveis: mesmo agente → mesmo uid depois de recarregar o arquivo; agentes e
  organizações diferentes nunca repetem id. (R2)
- A3. cgroups (raiz falsa): preparar um turno cria `agents/a-<uid>` com os três limites, liga os
  controladores na raiz e em `agents`, move o runner para `runner/` quando ele ocupa a raiz, e cria uma
  folha nova por turno. (R6)
- A4. Fim do turno (raiz falsa): escreve `1` em `cgroup.kill` e remove a folha; a outra folha do mesmo
  agente continua. (R7)
- A5. Como root, de verdade: um processo com o uid do agente A não lê um arquivo da pasta privada do
  agente B, e lê a pasta compartilhada da organização. (R3, R4)
- A6. Executor com `RUNNER_ISOLATION=linux` (cgroups off): o Claude falso roda com o uid do agente, com o
  gid da organização entre os grupos, `HOME` e `TMPDIR` próprios, e consegue ler o prompt e as settings.
  (R3, R4, R5)
- A7. Falha fechada: modo ligado sem root, ou cgroup v2 ausente sem o escape, não inicia; preparar
  isolamento com erro falha o turno sem iniciar o processo. (R8)

## Não validado neste ambiente

O container de desenvolvimento só tem cgroup v1. A3 e A4 usam a raiz falsa; a entrada real via
`CgroupFD` e o efeito dos limites precisam de uma máquina com cgroup v2 (roteiro manual no fim do PR).

## Notas da implementação

- Código: `runner/isolation.go` (config, identidades, cgroups, classificação das pastas, partida),
  `runner/isolation_linux.go` (troca de usuário, `CgroupFD`, ajuste de pastas por descritor com
  `openat` + `O_NOFOLLOW`, migração), `runner/isolation_other.go` (outros sistemas: erro claro).
- Por turno só a pasta de topo (e as intermediárias de `teams/<time>/…`) é ajustada; o conteúdo antigo é
  acertado uma vez na partida (`migrate`), antes de qualquer turno, para não percorrer árvores grandes
  (`node_modules`) a cada turno nem competir com agentes rodando.
- Uma pasta de outro agente no `cwd`/`addDirs` do turno faz o turno falhar (nunca vira compartilhada).
- Falhas de isolamento no turno usam o código `unknown` (ou `protocol` para entrada inválida) com
  mensagem "isolation unavailable: …", sem mudar o protocolo.
- Testes: A1–A4 e a classificação em `isolation_test.go`; A5–A7 em `isolation_linux_test.go` (A5 e A6
  trocam de uid de verdade e pulam sem root).

## Roteiro manual (máquina com cgroup v2)

1. Runner como root (serviço systemd com `Delegate=yes`), `RUNNER_ISOLATION=linux`, `ANTHROPIC_API_KEY`.
2. Na partida o log mostra "isolamento Linux ligado" com os limites e a raiz do cgroup.
3. Peça a um agente `cat` de um arquivo da pasta de outro agente: deve dar "Permission denied".
4. Peça um laço que crie processos (`:(){ :|:& };:` num terminal descartável) ou aloque memória: o
   agente para em `pids.max`/`memory.max` e a máquina segue respondendo; `cat
   /sys/fs/cgroup/<raiz>/agents/a-<uid>/pids.events` mostra os eventos `max`.
5. No fim do turno a folha `t-…` some e nenhum processo do agente fica vivo (`ps -u <uid>`).
