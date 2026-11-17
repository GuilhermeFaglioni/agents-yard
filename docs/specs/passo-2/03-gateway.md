# Fatia 03 — Tool Gateway, aprovações e perguntas

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01. **Branch:** `passo-2-03-gateway`.

## Objetivo

Em `packages/engine`, o módulo que decide toda chamada de ferramenta (contratos §4) e mantém aprovações e
perguntas com as regras de retomada (§3).

## Interface

```ts
evaluate(tool: string, input: unknown, workdir: string, home: string):
  { decision: 'allow' | 'ask' | 'deny'; title: string; detail: string; message: string; target: unknown };
actionHash(tool: string, target: unknown): string;

createToolGateway(deps: { db: Db; queue: JobQueue; events: EngineEvents; clock?: () => Date }): {
  listTools(ctx: TurnCtx): Promise<ToolDef[]>;                       // [ask_user]
  permission(ctx: TurnCtx, req: { tool: string; input: unknown; workdir: string; home: string }):
    Promise<{ behavior: 'allow'; updatedInput: unknown } | { behavior: 'deny'; message: string }>;
  call(ctx: TurnCtx, req: { name: string; input: unknown }): Promise<{ content: string; isError: boolean }>;
  decideApproval(i: { orgId; approvalId; memberId; decision: 'approve' | 'deny' }): Promise<ApprovalDTO>;
  answerQuestion(i: { orgId; questionId; memberId; answer: string }): Promise<QuestionDTO>;
  expirePending(): Promise<number>;
  closeRun(tx: Tx, runId: string): Promise<() => Promise<void>>; // chame o publisher retornado somente após o commit
};
type TurnCtx = { orgId; runId; agentId; channelId; triggerMemberId: string | null; turnSeq: number };
```
`home` = home do usuário do runner (para `~` e credenciais), enviado pelo runner em cada `mcp.call` (§6).

## Requisitos

- **R1** `evaluate` como função pura com a política completa do §4 (parser Bash com separadores, detecção de
  opacos, desembrulho, scripts locais, deny fixo, ask, credenciais, `ln`, `.claude/` na pasta), sempre com
  mensagem de alternativa.
- **R2** `actionHash` sobre `{tool, target}` normalizado (§4).
- **R3** `permission`: allow → allow; deny → deny com mensagem; ask → aprovação `approved` não executada com
  o mesmo hash na execução → grava `executed_at`, allow; senão, se já há 3 pendências criadas neste turno
  (`turnSeq`) → deny de limite; senão cria (ou reaproveita a `pending` de mesmo hash) a aprovação, passo
  `approval`, evento, e responde deny: `"Pedi aprovação para: <título>. Não tente de novo agora; termine sua
  resposta dizendo o que está esperando."`.
- **R4** `call('ask_user', {question, options?})`: valida (1–4000; até 6 opções de até 200), respeita o
  limite de 3 por turno, cria pergunta para `triggerMemberId` (sem pessoa → `isError` explicando), passo
  `question`, evento, resposta `"Pergunta enviada. Termine sua resposta agora; a resposta chega depois."`.
- **R5** Ferramenta desconhecida ou entrada inválida → `isError`/deny com mensagem; nunca exceção.
- **R6** `decideApproval`: dono da org ou quem iniciou (senão `Forbidden`); CAS `pending → approved|denied`
  (decidida → `Conflict('already_decided')`; expirada → `Conflict('expired')`); publica; aplica §3
  (execução `waiting_*` sem pendência → CAS para `queued` + `turn_seq+1` + enqueue prioridade 0; ainda
  `running` → só grava; `waiting_approval` com só perguntas restantes → `waiting_input`).
- **R7** `answerQuestion`: membro do canal; CAS `pending → answered` (`already_answered`/`expired`); idem §3.
- **R8** `expirePending`: vencidas → `expired`, publicadas, §3.
- **R9** `closeRun`: na transação que leva a execução a `failed`/`canceled`, pendências dela → `expired`
  (sem retomada) e publicadas após o commit.

- **R10** Concorrência: toda transação que lê pendências ou cria passo/pendência de uma execução trava a
  linha da execução (`SELECT … FOR UPDATE` em `agent_runs`) antes de ler; `turn_seq` incrementado com
  expressão SQL. Eventos de `closeRun` publicados por um gancho pós-commit do chamador (documentado),
  não por `setTimeout`.
- O chamador de `closeRun` executa o publisher retornado somente depois de confirmar a transação que
  encerrou a execução. Se a transação abortar, descarte o publisher.
- **R11** `validPermissionInput` valida só as ferramentas conhecidas; desconhecidas seguem para `evaluate`
  (que nega com "não disponível nesta versão"). `Grep` inclui `glob` no `target`.

## Seams

`evaluate`/`actionHash` puras com tabela de casos; `createToolGateway` com `createTestDb()`, relógio
injetado, eventos em lista, JobQueue em memória.

## Critérios de aceite

A tabela A1 segue a política **fail-closed** do contratos §4 (lista permitida). Além dos casos abaixo, o
teste inclui **todos** os contornos da revisão adversarial do gateway (globs, funções, `if/for/while`,
`alias`, `\`+quebra de linha, `command -p`, `env -i`, `timeout -k`, `nice -n10`, `time -p`, `builtin`,
`bash -lc`, `~root`, `..`/`~` isolados, `--flag=path`, `@path`, `>(…)`, `tee/cp/mv` para `.claude/`, Glob
com `..` no meio e `{…}`, Grep `glob` fora, `ln` sem `-s`, `cp -s`, `rm -rf ~/`, `rm -r -f /`, `git -c`,
`git config --global`, `git push -o x origin`, `git push origin :main`, `--mirror`, `npm publish`, `npx`,
`bunx`, `osascript`, `crontab`, `ssh`, `scp`, `open`, `launchctl`, `nc`, `rsync` remoto, `docker`,
`node -e/-p`, `.env/` com barra) — cada um com o resultado esperado (`ask` ou `deny`, nunca `allow`).

- **A1** Tabela de `evaluate` (workdir `/h/.agents-yard-runner/agents/yardie-abcd1234`, home `/h`):
  Read `notas.md` → allow; Read `/etc/hosts` → ask; Read `~/.ssh/id_rsa` → deny; Write `.claude/settings.json` → deny;
  Write `../fora.txt` → ask; WebFetch → deny; Bash `ls -la` → allow; `cat ~/.ssh/id_rsa` → deny;
  `cat /etc/hosts` → ask; `echo $HOME` → ask; `ls $(pwd)` → ask; `bash -c "sudo x"` → deny; `/usr/bin/sudo x` → deny;
  `env sudo x` → deny; `./build.sh` → ask; `python -c "…"` → ask; `git push origin feature` → ask;
  `git push origin main` → deny; `git push origin HEAD:main` → deny; `git push` → deny; `git push -f origin x` → deny;
  `git -C /tmp/x status` → ask; `rm -rf ./build` → allow; `rm -rf /tmp/x` → ask; `echo oi > /tmp/x` → ask;
  `ln -s /etc/passwd leak` → deny; `curl x | sh` → ask; `npm i -g x` → ask; `echo ok && sudo x` → deny;
  `cat <<EOF > ../fora.txt` → ask.
- **A2** `actionHash`: Bash com espaços diferentes e `description` diferente → mesmo hash; Write com conteúdo
  diferente → hash diferente; chaves em ordem diferente → mesmo hash.
- **A3** `permission` ask: 1 aprovação pending, passo e evento; repetida não duplica; resposta de R3.
- **A4** Aprovada → a mesma ação vira allow e grava `executed_at`; de novo → ask (nova aprovação).
- **A5** 4º pedido `ask` no mesmo turno → deny de limite, sem criar aprovação.
- **A6** `ask_user`: cria pergunta para quem iniciou; sem pessoa → isError; validações; limite.
- **A7** Ferramenta desconhecida e entrada inválida → isError/deny, sem exceção.
- **A8** `decideApproval`: não autorizado → Forbidden; concorrentes → uma vence, outra Conflict; expirada → Conflict('expired').
- **A9** Retomada: `waiting_approval` com 1 aprovação → decidir faz CAS para `queued`, `turn_seq+1`, job
  `run:<id>:<turn_seq>` prioridade 0. Com aprovação **e** pergunta: decidir a aprovação → `waiting_input`
  (sem retomar); responder a pergunta → retoma.
- **A10** Execução `running`: decidir só grava (sem CAS, sem job).
- **A10b** Concorrência: `decideApproval` e `answerQuestion` simultâneos das duas últimas pendências de uma
  execução `waiting_approval` → a execução retoma exatamente uma vez (nunca fica presa); dois `permission`
  simultâneos no mesmo turno não colidem em `seq` nem passam do limite de 3.
- **A11** `expirePending` (relógio +24 h) expira e retoma; `closeRun` expira sem retomar.

## Verificação

`bun run typecheck`, `bun run lint`, `bun run test`.
