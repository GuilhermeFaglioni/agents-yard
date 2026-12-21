# Fatia 04 — Trabalho em time (pasta da tarefa, espera por subtarefas)

**Origem:** teste real (2026-11-18): "Kit de lançamento" para o Time Dev terminou impedida porque (1) o líder escreveu
os arquivos na própria pasta e o revisor não podia lê-la (pediu aprovação e no mesmo turno reportou impedimento);
(2) o líder, esperando subtarefas, recebeu o lembrete "conclua ou impeça" e impediu a mãe.
**Dono:** GPT-6 Luna. **Branch:** `passo-5-04-time`.

## D1 Pasta da tarefa (compartilhada pela árvore)

- Cada tarefa raiz tem `RUNNER_HOME/tasks/<rootTaskId-curto>/` ("pasta da tarefa"). Toda execução `task`/`verify`
  da árvore pode ler e escrever nela; o resto continua igual (cwd = pasta do agente).
- Protocolo v6: `turn.addDirs?: string[]` (caminhos relativos a RUNNER_HOME, validados pelo runner: só `tasks/<id>`);
  o runner resolve os caminhos contra `RUNNER_HOME` efetivo (variável de ambiente ou default `~/.agents-yard-runner`),
  cria a pasta (0700), passa `--add-dir <abs>` ao Claude Code e inclui o caminho no sandbox
  (`filesystem.allowWrite`/equivalente) e no gateway (Read/Write/Edit/Glob/Grep dentro dela = allow; verify = só leitura).
  O relay do servidor preserva `turn.addDirs` e `turn.tools` no frame v6, sem encaminhar os metadados internos do engine.
- O engine envia apenas o caminho relativo pelo protocolo; o runner é a fonte do caminho absoluto e acrescenta ao prompt
  de toda execução `task`/`verify`: "Pasta compartilhada da tarefa: <caminho absoluto>. Entregáveis e arquivos que outros
  membros precisam ver ficam aqui." O líder também recebe a instrução de distribuir o trabalho e gravar os entregáveis
  nessa pasta. Verificador lê entregas ali (além da pasta do responsável).
## D2 Espera por subtarefas

- Fim de turno de execução `task` cuja tarefa tem filhas abertas (`open|in_progress|in_review|blocked`) e o agente não
  chamou `complete_task`/`report_blocker`: a execução termina `done` **sem lembrete e sem impedimento**; a tarefa fica
  `in_progress` (evento `waiting_children`).
- Quando a última filha aberta termina (`done`/`canceled`), o motor cria execução `task` do responsável da mãe (líder,
  se time) com "Todas as subtarefas terminaram: <lista com status e resumo>. Confira na pasta da tarefa e conclua com
  `complete_task` ou reporte impedimento." (já existe aviso de filha impedida: manter.)
- Prompt do líder: "Depois de distribuir, termine o turno; você será chamado quando as subtarefas terminarem. Não
  reporte impedimento só por estar esperando."
- Em tarefas de time, a verificação lê também a pasta `orgs/<orgId>/teams/<teamId>` do time
  responsável, em modo somente leitura, e o gateway inclui essa raiz em `readOnlyPaths`. O prompt
  do verificador informa esse caminho.
- Quando uma filha termina e há irmãs `blocked`, inicia uma execução `task` para o responsável da
  tarefa mãe (líder se atribuída ao time) e registra no evento `started` o motivo `child_done`, a
  filha concluída e cada irmã impedida com `needs`. Oriente o líder a chamar `resume_task` quando a
  dependência estiver satisfeita. Mantém os limites por árvore e deduplicação de execuções ativas.
- `resume_task {taskId,note}` retoma tarefa `blocked` com impedimento `by: 'agent'`, muda para
  `in_progress`, registra `unblocked` e inicia execução do responsável com `note` no prompt. Está
  disponível ao criador, ao responsável da tarefa mãe ou líder do time responsável; não existe em
  verify. Humanos podem retomar pela API de tarefas para tarefas visíveis.
- O prompt do líder recomenda ordenar tarefas dependentes ou criá-las somente após suas
  dependências terminarem, e usar `resume_task` em vez de deixar uma filha bloqueada. `report_blocker`
  explica que esperar uma irmã é válido porque o líder poderá retomar a tarefa.
## D3 Aprovação pendente

- `report_blocker` e `complete_task` num turno que criou aprovação/pergunta ainda pendente → `isError`: "Há um pedido
  de aprovação/pergunta pendente; termine o turno e aguarde a decisão."
## Critérios de aceite

- **A1** Argv do runner com `--add-dir` e settings do sandbox incluindo a pasta; runner recusa addDirs fora de `tasks/`.
- **A2** Gateway: membro da árvore lê/escreve na pasta da tarefa (allow); verify só lê; agente fora da árvore → ask.
- **A3** Líder distribui e termina → mãe `in_progress` sem lembrete; filhas concluem → líder acordado uma vez com o
  resumo; líder conclui → verify da mãe.
- **A4** report_blocker após pedir aprovação no mesmo turno → isError.
- **A5** Paridade do protocolo v6; hello v5 recusado.
## Verificação

`bun run typecheck && bun run lint && bun run test` (inclui Go).
