# Fatia 02 — Ferramentas, término e verificação (motor/gateway)

**Dono:** back-end (GPT-6 Luna). **Depende de:** 01. **Branch:** `passo-4-02-motor`.

## Requisitos

- **R1** Ferramentas do §3 no gateway (`listTools` conforme o `reason` da execução), com validações,
  limites de profundidade/abertas e passo `task`.
- **R2** Fim de execução `task`/`verify` aplica §2 (lembrete único, `blocked` por `no_completion`/
  `no_verdict`/`run_failed`), na transação do término.
- **R3** `complete_task` cria execução `verify` sem sessão; `reject_task` reabre execução `task` do
  responsável retomando a sessão dele; 3 reprovações → `blocked`.
- **R4** Prompts do §4; leitura (Read/Glob/Grep) liberada na pasta do responsável só durante `verify`
  (gateway `evaluate` recebe o contexto), escrita negada.
- **R5** Execuções `task` não postam texto final como mensagem solta sem vínculo: a mensagem do agente
  leva `task_id` (fica no bloco abaixo do cartão).

## Critérios de aceite

- **A1** Fluxo feliz: task → complete_task (evidência completa) → verify → approve → `done`.
- **A2** Evidência faltando critério → isError, tarefa segue `in_progress`.
- **A3** Reprovar → nova execução do responsável na mesma sessão com o motivo no prompt; 3ª reprovação → blocked.
- **A4** Turno termina sem concluir → lembrete (mesma execução, turn_seq+1) → de novo sem → blocked no_completion.
- **A5** report_blocker → blocked com reason/needs; execução falha de vez → blocked run_failed.
- **A6** create_task de agente: subtarefa com parent/root; profundidade 4 e 11ª aberta → isError.
- **A7** Ferramentas fora do contexto (approve em execução task, complete em verify) → isError.
- **A8** Verificador lê arquivo na pasta do responsável (allow) e não escreve (deny/ask conforme política).
- **A9** Concorrência: approve e cancel simultâneos → um vence, estado consistente.

## Verificação

`bun run typecheck && bun run lint && bun run test`.
