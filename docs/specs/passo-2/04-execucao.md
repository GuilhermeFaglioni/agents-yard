# Fatia 04 — Execução com ferramentas, espera e retomada (motor + servidor)

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01, 02 (tipos v3), 03. **Branch:** `passo-2-04-execucao`.

## Requisitos (motor, `execute-run.ts` e `post-message.ts`)

- **R1** Todo enfileiramento de `agent_run.execute` (postMessage, retentativa, retomada) faz `turn_seq+1` na
  mesma transação e usa `jobKey = run:<id>:<turn_seq>` (substitui o esquema `run:<id>:<attempt>`).
  `attempts` só sobe em tentativa após erro; retomada não consome tentativas.
- **R2** `tool_call`/`tool_result` → passos (`seq` sequencial, ≤ 4.000), transcript, e `run.step` em memória
  com `StepDTO` (inclui `channelId`).
- **R3** Fim de turno conforme contratos §3 (waiting / queued com resultado a entregar / done), com o texto
  postado se não vazio; `empty_reply` só quando vai para `done`.
- **R4** Retomada: com resultados a entregar, `resumeSessionId` = sessão da própria execução e `prompt` =
  resultados (§3); `delivered_at` gravado na transação do CAS `queued → running`;
  `context.data.resumedWith = n` (quantos resultados). Com `session_lost` na retomada: contexto do canal
  reconstruído + resultados ao fim.
- **R5** `BrainTurn.toolToken` aleatório (32 bytes base64url) por turno; `TurnCtx` montado com
  `triggerMemberId = mensagem-gatilho.author_member_id` e `turnSeq`.
- **R6** Transições para `failed`/`canceled` chamam `gateway.closeRun` na mesma transação.

## Requisitos (servidor)

- **R7** Hub v3: aceita só `protocolVersion = 3`. Relé `mcp.call`: `turnId` precisa ser turno em andamento
  naquele socket e `toolToken` conferir (senão `ok:false forbidden`); chama o gateway com o `TurnCtx` do
  turno; erros viram `ok:false` (`invalid`/`internal`), nunca derrubam o socket.
- **R8** Rotas §7 e `GET …/messages` com `runs` incluindo `waiting_*`, `steps`, `approvals`, `questions`.
- **R9** `approval.updated`/`question.updated` via NOTIFY + hidratação; `run.step` em memória; fila por canal.
- **R10** Worker: `gateway.expirePending()` a cada minuto sem sobreposição e aguardado no shutdown.
- **R11** Seed: instruções do `@yardie` dizem que ele pode criar/editar arquivos na pasta dele, rodar
  comandos, e usar `ask_user` quando faltar algo que só a pessoa sabe; atualiza o agente se já existir.

## Critérios de aceite

- **A1** Cérebro falso com `tool_call`/`tool_result`/`done`: passos na ordem e `run.step` publicados.
- **A2** Turno cujo cérebro chama `gateway.permission` (ask) e termina sem texto → `waiting_approval`, sem
  `empty_reply`, sem mensagem.
- **A3** Decidir retoma: turno novo com prompt "Aprovado por …", `resumeSessionId` da execução,
  `delivered_at` gravado; no turno novo a mesma ação é allow.
- **A4** Decisão feita **durante** o turno (execução `running`): no fim do turno vai direto a `queued` e
  retoma com o resultado.
- **A5** Duas pendências no mesmo turno (aprovação + pergunta): a retomada só acontece com as duas
  resolvidas e o prompt traz os dois resultados.
- **A6** `turn_seq`/`jobKey` únicos em 3 retomadas seguidas; `attempts` inalterado.
- **A7** Execução que falha com pendência → pendência `expired`.
- **A8** Hub: `mcp.call` com token errado ou turno de outro socket → `forbidden`; válido → resposta do gateway.
- **A9** Rotas: 403 `not_allowed`, 409 `already_decided`/`already_answered`/`expired`; GET devolve
  `waiting_*`, steps, approvals, questions.
- **A10** Fim a fim sem rede: runner falso pede permissão para `git push origin x` → navegador falso recebe
  `approval.updated` pending e a execução fica `waiting_approval`; POST da decisão → retoma → `done`.
- **A11** Runtime: `expirePending` a cada minuto sem sobreposição. Seed: instruções novas do `@yardie`.

## Verificação do orquestrador (manual)

- **M1** Claude real: arquivo criado na pasta com passos visíveis; comando sensível vira cartão; aprovar retoma.

## Verificação

`bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`.
