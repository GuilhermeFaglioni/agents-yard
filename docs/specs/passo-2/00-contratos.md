# Passo 2 — Contratos compartilhados

Estende `docs/specs/passo-1/00-contratos.md` (continua valendo onde não for alterado aqui). Mudança neste
arquivo vem **antes** do código e é avisada ao orquestrador.

Fatos verificados no Claude Code 2.1.323 (revisão das specs): Read/Write **dentro** do `cwd` (com
`--permission-mode acceptEdits`) **não** chamam o `--permission-prompt-tool`; Read/Glob/Grep/Write **fora**
do `cwd` chamam; Bash sempre chama (com `--allowedTools` só `mcp__yard`); uma negação vira `tool_result`
com `is_error: true` e o turno **continua**; sem `--setting-sources ""` o CLI carrega `.claude/settings.json`
do `cwd` e plugins do usuário; o `--mcp-config` aceita servidor `type: "http"` com `headers`.

## 1. Glossário (novos termos)

| Termo | Significado |
|---|---|
| Ferramenta (`tool`) | O que o cérebro chama. **Do CLI** (Read, Edit, Write, Glob, Grep, Bash, executadas pelo Claude Code) ou **nativa** (nossas, pela ponte MCP; no passo 2 só `ask_user`). |
| Ponte MCP | Servidor MCP **HTTP em 127.0.0.1, porta efêmera, dentro do processo do runner**, um por turno, protegido por um segredo local do turno. Repassa `tools/list`, `tools/call` e o pedido de permissão ao servidor. Não tem ferramentas próprias. |
| Pedido de permissão | O Claude Code chama `mcp__yard__permission` quando precisa de autorização; a resposta vem do Tool Gateway. |
| Tool Gateway | Único lugar que decide uma chamada (motor). |
| Pendência | Aprovação ou pergunta `pending` de uma execução. |
| Resultado a entregar | Aprovação/pergunta já resolvida (decidida, respondida ou expirada) cujo resultado ainda não foi levado ao agente (`delivered_at` nulo). |
| Pasta do agente | `<RUNNER_HOME>/agents/<handle>-<id8>/` = `cwd` do turno = `workdir`. |

## 2. Dados (mudanças)

Timestamps `timestamptz`; `org_id not null references organizations(id)` em tudo, como no passo 1.

### `agent_runs`
- `status` passa a incluir `waiting_approval` e `waiting_input`.
- Nova coluna `turn_seq int not null default 0`: número de turnos **enfileirados** da execução; cada
  enfileiramento (inicial, retentativa, retomada) faz `turn_seq = turn_seq + 1` na mesma transação e usa
  `jobKey = run:<id>:<turn_seq>`. `attempts` continua contando só tentativas de erro (§3 do passo 1).

### `agent_run_steps.kind`
Inclui `tool_call | tool_result | approval | question`.
- `tool_call.data`: `{ toolUseId, name, origin: 'cli'|'native', input (≤ 4.000 caracteres) }`
- `tool_result.data`: `{ toolUseId, ok, output (≤ 4.000 caracteres) }`
- `approval.data` / `question.data`: `{ approvalId | questionId, status }`

### `approvals` (nova)
`id`, `org_id`, `run_id`, `agent_id`, `channel_id`, `tool_name`, `input` (jsonb), `action_hash`, `title`,
`detail`, `status` (`pending|approved|denied|expired`), `decided_by_member_id`, `decided_at`, `expires_at`
(+24 h), `executed_at`, `delivered_at`, `created_at`. Índices `(run_id)`, `(status, expires_at)`.

### `agent_questions` (nova)
`id`, `org_id`, `run_id`, `agent_id`, `channel_id`, `asked_member_id`, `question` (1–4000), `options` (jsonb,
padrão `[]`), `status` (`pending|answered|expired`), `answer`, `answered_by_member_id`, `answered_at`,
`expires_at` (+24 h), `delivered_at`, `created_at`. Índices `(run_id)`, `(status, expires_at)`.

## 3. Máquina de estados (mudanças)

```
running ──► waiting_approval | waiting_input ──► queued     (nenhuma pendência restante)
running ──► queued                                          (fim de turno sem pendência mas com resultado a entregar)
running ──► failed | canceled  → pendências da execução viram expired (sem retomada)
```
- **Fim de turno** (o CLI terminou o turno normalmente), numa transação com CAS a partir de `running`:
  1. se há pendência da execução → `waiting_approval` (se houver aprovação pendente) ou `waiting_input`;
  2. senão, se há resultado a entregar (alguém decidiu durante o turno) → `queued` + enfileira a retomada;
  3. senão → `done` (como no passo 1).
  O texto do agente, se não vazio, é postado como mensagem (com `run_id`) nos três casos. **`empty_reply`
  só se aplica ao caso 3.**
- **Decisão/resposta/expiração** grava o resultado. Se a execução está em `waiting_approval` **ou**
  `waiting_input` e não sobrou pendência, faz CAS `waiting_* → queued` e enfileira a retomada (prioridade 0).
  Se a execução ainda está `running`, só grava (o fim de turno trata). Se está `waiting_*` e ainda há
  pendência, rebaixa `waiting_approval → waiting_input` quando só restarem perguntas.
- **Retomada** (`executeRun` encontra resultados a entregar): `resumeSessionId` = `brain_session_id` da
  própria execução; `prompt` = todos os resultados a entregar, em ordem de criação, um por linha:
  `"Aprovado por <pessoa>: <título>. Pode executar agora."`, `"Negado por <pessoa>: <título>. Não execute;
  siga sem isso ou proponha alternativa."`, `"Pedido de aprovação expirou: <título>."`, `"Resposta de
  <pessoa> à pergunta \"<pergunta>\": <resposta>"`, `"Sua pergunta \"<pergunta>\" expirou sem resposta."`.
  A transação do CAS `queued → running` marca `delivered_at` neles.
- **Retomada com `session_lost`**: a retentativa reconstrói o contexto do canal (como uma execução nova) e
  acrescenta os resultados a entregar ao fim do prompt.
- `recoverStaleRuns` ignora `waiting_*`.
- Um worker expira pendências vencidas a cada minuto (sem sobreposição) e aplica as regras acima.

## 4. Política (Tool Gateway)

Avaliada no servidor sobre o nome da ferramenta, a entrada e o `workdir`. Resultado `allow | ask | deny`
com uma **mensagem que diz o que fazer em vez**. Regra de combinação: o pior vence (`deny` > `ask` > `allow`).

**Caminhos**: resolvidos como texto a partir do `workdir` (`~` e `~/` = home do runner, `..` e `~`
isolados também contam, barra final removida, `~usuario` → ask);
"dentro" = prefixo do `workdir` após normalizar. **Credenciais** (sempre `deny`): `~/.ssh`, `~/.aws`,
`~/.config/gcloud`, `~/.claude`, arquivos de configuração diretamente na raiz do `RUNNER_HOME` (derivado
do `workdir`: dois níveis acima de `agents/<pasta>`; e também `~/.agents-yard-runner`), `/etc/shadow`, `/etc/sudoers` e arquivos `.env`
fora do `workdir`. A subárvore `~/.agents-yard-runner/agents/` contém workdirs dos agentes; nela, cada
workdir segue as regras normais de dentro/fora abaixo, para que o próprio agente possa ler e editar seus
arquivos e pedir aprovação ao acessar um workdir vizinho.

| Ferramenta | Regra |
|---|---|
| Read, Glob, Grep | dentro → `allow` (o CLI nem pergunta); fora → `ask`; credencial → `deny`. Glob: o `pattern` e o `path` inteiros são inspecionados (`..` em qualquer posição, `/` inicial, `~`, `{…}` com `/` → ask). Grep: `path` e `glob` inspecionados |
| Edit, Write, NotebookEdit | dentro → `allow`; fora → `ask`; credencial → `deny`; caminho em `<workdir>/.claude/` → `deny` |
| Bash | abaixo |
| outras do CLI (WebFetch, WebSearch, Task, …) | `deny` ("não disponível nesta versão") |
| `ask_user` | `allow` |

**Bash — lista do que é permitido (fail-closed).** Revisão adversarial do gateway mostrou que uma lista
de proibidos sobre o texto do comando é contornável de muitas formas; o passo 2 inverte: **só passa direto
o que reconhecemos como trabalho comum de desenvolvimento, com todos os caminhos dentro da pasta**; todo o
resto pede aprovação. A fronteira forte virá do isolamento por usuário do SO (Linux, passo futuro).

1. **Pré-processamento**: remover continuações `\<quebra de linha>`; depois separar comandos por `;`,
   `&&`, `||`, `|`, `&` e quebra de linha. Avaliar cada comando; o pior vence.
2. **`ask` imediato (opaco ou estrutural)** se o comando contém: expansão (`$`, `` ` ``, `<(`, `>(`),
   glob (`*`, `?`, `[`, `{…}`), palavra-chave ou estrutura de shell (`{`, `}`, `(`, `)`, `if`, `then`,
   `elif`, `else`, `fi`, `for`, `while`, `until`, `do`, `done`, `case`, `esac`, `function`, `()`),
   `alias`, `eval`, `exec`, `source`, `.`, `builtin`, `command`, `env`, `nohup`, `nice`, `time`, `timeout`,
   `xargs`, `sh|bash|zsh|dash|fish` (com ou sem `-c`), `~usuario`, `#` fora de aspas, aspas `$'…'`, barra
   invertida em nome de programa, ou o parser não entende.
3. **`deny` fixo** (antes da lista): programa `sudo`, `su`, `doas`, `mkfs*`, `shutdown`, `reboot`, `halt`,
   `launchctl`, `crontab`, `osascript`; qualquer token que resolva para credencial; `git push` com
   `--force|-f|--force-with-lease|--mirror|--all|--delete|-d` ou refspec com `+` ou que comece com `:` ou
   cujo destino seja `main|master|HEAD:main|HEAD:master|refs/heads/main|refs/heads/master`; `git push` sem
   remoto e ramo explícitos; `ln` (qualquer forma) e `cp -s|--symbolic-link` com qualquer operando fora do
   `workdir`; `rm` recursivo (`-r`, `-R`, `--recursive`, combinado ou separado) sobre `/`, `~`, `..` ou
   qualquer caminho fora do `workdir`.
4. **Lista permitida** (`allow` **se e somente se** todos os operandos que parecem caminho — palavras que
   não começam com `-`, valores após `=` em flags `--x=valor`, valores colados `-Cvalor`/`-ovalor`, e o que
   vem depois de `@` — resolvem para **dentro** do `workdir` e nenhum vai para `<workdir>/.claude/`):
   - leitura/arquivos: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg`, `find` (sem `-exec|-execdir|-ok|-delete|-fprint*`),
     `tree`, `stat`, `file`, `diff`, `cmp`, `sort`, `uniq`, `cut`, `tr`, `jq`, `echo`, `printf`, `pwd`,
     `true`, `false`, `test`, `[` não (é glob → ask), `basename`, `dirname`, `realpath`, `which`;
   - escrita na pasta: `mkdir`, `touch`, `cp` (sem `-s`), `mv`, `rm` (dentro), `tee`, `sed`, `awk`, `chmod`,
     `tar` (sem `-C`/`--directory` fora), `zip`, `unzip`;
   - git local: `git` com subcomando em `status`, `diff`, `log`, `show`, `add`, `commit`, `restore`, `reset`
     (sem `--hard`… `--hard` → ask), `checkout`, `switch`, `branch`, `stash`, `init`, `rev-parse`, `fetch`,
     `pull`, `merge`, `rebase`, `tag` (sem push); **qualquer** `git -c`, `git -C`, `git --git-dir`,
     `git --work-tree`, `git config` → `ask`; `git push` (após o deny) → `ask`; `git clone` → `ask`;
   - toolchains locais: `node <arquivo dentro>` (sem `-e|--eval|-p|--print`), `bun` / `npm` / `pnpm` / `yarn`
     com subcomando `run`, `test`, `install`, `i`, `ci`, `add`, `remove`, `build`, `exec` não (→ ask),
     sem `-g|--global`; `python|python3 <arquivo dentro>` (sem `-c`); `pip install` só com `--target`
     dentro ou dentro de venv da pasta; `go` `build|test|run|vet|fmt|mod`; `cargo` `build|test|run|check|fmt`;
     `make`, `tsc`, `biome`, `eslint`, `prettier`, `vitest`, `jest`, `pytest`.
5. **Qualquer outro programa** (incluindo `curl`, `wget`, `ssh`, `scp`, `rsync`, `nc`, `docker`, `npx`,
   `bunx`, `pnpx`, `open`, `npm publish`, `gh`, …) → `ask`.
6. Redirecionamentos `>`, `>>`, `<`, `&>`, `2>`: o alvo é tratado como operando-caminho (fora → ask;
   credencial → deny; `.claude/` → deny).

**Limite por turno**: no máximo 3 pendências criadas por turno; acima disso, `ask` vira `deny` com
"Você já pediu 3 coisas neste turno. Termine sua resposta agora explicando o que está esperando."

**`action_hash`** = `sha256` do JSON canônico (chaves ordenadas) de `{ tool, target }`, onde `target` é:
Bash → comando com espaços colapsados e sem `description`; Read/Glob/Grep → caminhos normalizados e
padrão; Write → caminho normalizado + conteúdo exato; Edit → caminho + `old_string` + `new_string`.
Aprovação `approved` não executada com o mesmo hash na mesma execução → `allow` e grava `executed_at`.

## 5. Cérebro (mudanças em `BrainEvent`)

```ts
| { type: 'tool_call'; toolUseId: string; name: string; input: unknown; origin: 'cli' | 'native' }
| { type: 'tool_result'; toolUseId: string; ok: boolean; output: string }
```
Emitidos pelo runner, na ordem: `tool_call` a partir dos blocos `tool_use` das linhas `type: "assistant"`;
`tool_result` a partir dos blocos `tool_result` das linhas `type: "user"` (conteúdo string ou lista de
blocos de texto; `ok = !is_error`). A ferramenta `mcp__yard__permission` não gera eventos. `output` ≤ 16 KiB
no fio (o banco guarda ≤ 4.000 caracteres).

## 6. Protocolo servidor ↔ runner (versão 3)

`PROTOCOL_VERSION = 3`; o servidor recusa outras versões com 1008.

| Frame | Direção | Campos |
|---|---|---|
| `request` `brain.turn` | servidor → runner | igual ao v2 + `turn.toolToken` (aleatório por turno) |
| `mcp.call` | runner → servidor | `id`, `turnId` (o `id` do `request`), `toolToken`, `kind: 'list' \| 'call' \| 'permission'`, `name?`, `input?`, `workdir`, `home` (home do usuário do runner) |
| `mcp.result` | servidor → runner | `id`, `ok: true, result` \| `ok: false, error: { code: 'forbidden' \| 'invalid' \| 'internal' \| 'timeout', message }` |

- `list` → `result: { tools: [{ name, description, inputSchema }] }`; `call` → `{ content: string, isError: boolean }`;
  `permission` → `{ behavior: 'allow', updatedInput } | { behavior: 'deny', message }`.
- O servidor só aceita `mcp.call` de turno em andamento **naquele socket** com o `toolToken` dele (senão
  `forbidden`). O `toolToken` nunca sai do processo do runner (não vai para env nem argv do CLI).

## 7. API HTTP

Mesmas regras do passo 1 (org → canal; mutações com Origin confiável e JSON).

| Método | Rota | Corpo | Resposta |
|---|---|---|---|
| POST | `/api/orgs/:orgId/approvals/:approvalId/decision` | `{ decision: 'approve' \| 'deny' }` | `200 { approval }`; `403 not_allowed`; `409 already_decided`; `409 expired` |
| POST | `/api/orgs/:orgId/questions/:questionId/answer` | `{ answer: string 1–4000 }` | `200 { question }`; `409 already_answered`; `409 expired` |

Quem decide aprovação: dono da org ou quem iniciou a execução. Quem responde: membro do canal.

`GET …/messages` passa a devolver em `runs` também as execuções `waiting_approval`/`waiting_input` da página,
e mais `steps: StepDTO[]` (só `tool_call`/`tool_result` das execuções em `runs`, máx. 50 por execução),
`approvals: ApprovalDTO[]` e `questions: QuestionDTO[]` (pendentes ou resolvidas há < 24 h, das execuções da página).
`RunDTO.status` inclui os dois estados novos.

```ts
type StepDTO = { runId: string; channelId: string; seq: number; kind: 'tool_call' | 'tool_result';
  name: string | null; summary: string; ok: boolean | null; createdAt: string };
type ApprovalDTO = { id: string; runId: string; agentId: string; channelId: string; title: string;
  detail: string; status: 'pending' | 'approved' | 'denied' | 'expired';
  decidedBy: { id: string; name: string } | null; expiresAt: string; createdAt: string };
type QuestionDTO = { id: string; runId: string; agentId: string; channelId: string; question: string;
  options: string[]; status: 'pending' | 'answered' | 'expired'; answer: string | null;
  answeredBy: { id: string; name: string } | null; createdAt: string };
```
`summary`: `tool_call` → linha legível (`Write notas.md`, `Bash: ls -la`), ≤ 200; `tool_result` → 1ª linha
da saída, ≤ 200.

## 8. Tempo real (novos eventos)

| Evento | Campos |
|---|---|
| `run.step` | `step: StepDTO` (em memória, como `run.delta`; roteado por `step.channelId`) |
| `approval.updated` | `approval: ApprovalDTO` (NOTIFY com referência + hidratação) |
| `question.updated` | `question: QuestionDTO` (idem) |
