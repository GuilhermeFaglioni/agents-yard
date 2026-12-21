# Passo 1 — Um agente responde no chat

**Meta:** uma pessoa @menciona um agente num canal e ele responde, pensando com o **Claude Code na
assinatura** (via runner), com a execução, os passos e o uso registrados.

## Decisões

| Tema             | Decisão                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Fila de jobs     | Graphile Worker (MIT, só Postgres). Job enfileirado por SQL na mesma transação da mensagem; `job_key` para dedupe; prioridades 0/1/2 |
| Primeiro cérebro | Claude Code na assinatura, rodando no runner (`claude -p`, stream-json, `--resume`)                                                  |
| Cérebros por API | Vercel AI SDK, por trás do nosso Model Gateway — entra num passo seguinte                                                            |
| Interface        | Chat mínimo já com `design/tokens.css`                                                                                               |

## Entra

1. **Dados:** organização, membro, canal, mensagem (com `hop`), agente (nome, handle, instruções,
   cérebro, máquina), `agent_runs` (estado + transcript JSON), `agent_run_steps`, `usage_records`.
   Tudo com `org_id`.
2. **Mensagem → execução:** postar mensagem resolve `@menções` e, na mesma transação, cria o
   `agent_run` (`unique(trigger_message_id, agent_id)`) e enfileira o job.
3. **Executor mínimo:** `queued → running → done | failed`, transições compare-and-set, passos
   `context`, `model_call`, `message`, `error`. Falha transitória tenta de novo; permanente falha com motivo.
4. **Cérebro Claude Code:** interface `Brain` no motor; o servidor manda o turno ao runner, que roda
   `claude -p --input-format stream-json --output-format stream-json`, sessão por (agente, canal) com
   `--resume`, prompt por stdin, nunca por argumento de shell. O runner devolve eventos (texto,
   uso do plano, limite, fim, erro) e o texto final vira a mensagem.
5. **Runner:** pareamento por token (já existe), operação `brain.turn` no protocolo (nova versão),
   pasta de trabalho por agente. Isolamento fraco (Mac).
6. **Realtime:** mensagem nova e estado "executando" chegam ao navegador pelo WebSocket.
7. **Web:** login, um canal, lista de mensagens (pessoa com balão, agente sem balão), compositor com
   `@menção`, indicador de execução. Cadastro do agente por seed/script, sem tela ainda.

## Fica para depois

Ferramentas e Tool Gateway, aprovações, orçamento com reserva, controle de término, detector de
círculos, chefes e bot do workspace, threads, DMs, tarefas, ponte MCP, cérebros por API, isolamento
Linux, fila de máquina.

## Pronto quando

- `@agente oi` num canal gera uma resposta do Claude Code em segundos, visível ao vivo.
- A execução aparece em `agent_runs` como `done`, com os passos em `agent_run_steps`.
- Matar o runner no meio do turno deixa a execução `failed` com motivo (ou retentada), nunca presa.
- Testes unitários do executor e do dispatch rodam sem rede (cérebro falso).
