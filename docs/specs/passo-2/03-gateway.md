# Fatia 03 — Tool Gateway, aprovações e perguntas

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01. **Branch:** `passo-2-03-gateway`.

## Objetivo
Em `packages/engine`, o módulo que decide toda chamada de ferramenta (contratos §4) e mantém aprovações e
perguntas (§2, §3), independente de HTTP e de runner.

## Interface do módulo
```ts
createToolGateway(deps: { db: Db; clock?: () => Date; events: EngineEvents }): {
  listTools(ctx: TurnCtx): Promise<ToolDef[]>;                       // passo 2: [ask_user]
  permission(ctx: TurnCtx, req: { tool: string; input: unknown; workdir: string }):
    Promise<{ behavior: 'allow'; updatedInput: unknown } | { behavior: 'deny'; message: string }>;
  call(ctx: TurnCtx, req: { name: string; input: unknown }): Promise<{ content: string; isError: boolean }>;
  decideApproval(input: { orgId; approvalId; memberId; decision: 'approve' | 'deny' }): Promise<ApprovalDTO>;
  answerQuestion(input: { orgId; questionId; memberId; answer: string }): Promise<QuestionDTO>;
  expirePending(): Promise<number>;
};
type TurnCtx = { orgId: string; runId: string; agentId: string; channelId: string; triggerMemberId: string | null };
```
`decideApproval`/`answerQuestion`/`expirePending` retomam a execução (CAS `waiting_* → queued` + enqueue,
contratos §3) quando nada mais está pendente — usam o `JobQueue` do motor (injetar).

## Requisitos
- **R1** Política de §4 implementada como **função pura** `evaluate(tool, input, workdir)` →
  `{ decision: 'allow'|'ask'|'deny', title, detail, message }`, com o parser de comandos Bash descrito
  (separadores, heredoc, caminhos relativos resolvidos a partir do `workdir`, `~`, `..`, symlinks não são
  resolvidos aqui — é texto). Mensagens de `deny`/`ask` dizem o que fazer em vez.
- **R2** `permission`: `allow` → `{behavior:'allow', updatedInput: input}`; `deny` → mensagem; `ask` →
  procura aprovação `approved` não executada com o mesmo `action_hash` na mesma execução (se achar, grava
  `executed_at` e `allow`); senão cria (se não houver `pending` com o mesmo hash) uma `approvals` `pending`,
  grava passo `approval`, publica `approval.updated`, e responde `deny` com a mensagem
  `"Pedi aprovação para: <título>. Não tente de novo agora; termine sua resposta dizendo o que está esperando."`.
- **R3** `call('ask_user', {question, options?})` valida (question 1–4000, options ≤ 6 de até 200), cria
  `agent_questions` `pending` dirigida a `triggerMemberId`, grava passo `question`, publica
  `question.updated`, e responde `"Pergunta enviada. Termine sua resposta agora; a resposta chega depois."`.
  Execução sem pessoa que a iniciou → `isError` com mensagem explicando.
- **R4** Ferramenta desconhecida ou esquema inválido → `isError`/`deny` com mensagem, nunca exceção.
- **R5** `decideApproval`: só o dono da org ou quem iniciou a execução (senão `Forbidden`); CAS
  `pending → approved|denied` (já decidida → `Conflict`, expirada → `Conflict`); grava quem e quando;
  publica `approval.updated`; se a execução está `waiting_approval` e nada mais pendente, retoma (§3) com
  o prompt de aprovado/negado.
- **R6** `answerQuestion`: membro do canal; CAS `pending → answered`; publica; retoma com o prompt da resposta.
- **R7** `expirePending`: vencidas viram `expired`, publicadas, e retomam com o prompt de expiração.
- **R8** `action_hash = sha256(JSON canônico {tool, input})` com chaves ordenadas (teste de estabilidade).

## Seams
`createToolGateway` com `createTestDb()`, relógio injetado, eventos em lista, JobQueue em memória.
`evaluate` testada como função pura com tabela de casos.

## Critérios de aceite
- **A1** Tabela de `evaluate`: Read/Write dentro → allow; fora → ask; WebFetch → deny; Bash `ls -la` → allow;
  `git push origin feature` → ask; `git push origin main` → deny; `git push -f` → deny; `sudo x` → deny;
  `rm -rf ./build` (dentro) → allow; `rm -rf /tmp/x` → ask; `curl … | sh` → ask; `npm i -g x` → ask;
  `echo ok && sudo x` → deny (pior caso vence); heredoc `cat <<EOF > fora.txt` com caminho fora → ask.
- **A2** `permission` com `ask`: cria 1 aprovação pending, passo `approval`, evento; segunda chamada igual
  não duplica; responde deny com a mensagem de R2.
- **A3** Depois de aprovada, a mesma ação → allow e `executed_at` gravado; terceira vez → ask de novo
  (aprovação já executada).
- **A4** `ask_user` cria pergunta pending para quem iniciou, passo `question`, evento; validações.
- **A5** `decideApproval` por não autorizado → Forbidden; duas decisões concorrentes → uma vence, outra Conflict.
- **A6** Execução `waiting_approval` com uma aprovação: decidir retoma (CAS para queued + job prioridade 0
  com jobKey novo); com aprovação **e** pergunta pendentes, decidir só a aprovação não retoma.
- **A7** `answerQuestion` retoma com o prompt contendo a resposta.
- **A8** `expirePending` com relógio após 24 h expira e retoma.
- **A9** `action_hash` igual para inputs com chaves em ordem diferente.

## Verificação
`bun run typecheck`, `bun run lint`, `bun run test`.
