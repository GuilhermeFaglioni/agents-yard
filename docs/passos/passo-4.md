# Passo 4 — Tarefas que terminam

**Meta:** um pedido vira **tarefa** com critérios de aceite, e só termina de dois jeitos: **concluída e
verificada** contra os critérios, ou **impedida** com o motivo escalado a uma pessoa. Nada fica parado
em silêncio.

## Decisões

| Tema      | Decisão                                                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tarefa    | Título, descrição, critérios de aceite (lista), responsável (agente), verificador (agente), canal, origem (mensagem), tarefa-mãe opcional                                                                          |
| Estados   | `open → in_progress → in_review → done`; `blocked` e `canceled` a partir de qualquer estado ativo                                                                                                                  |
| Criar     | Pessoa (interface ou "transformar em tarefa" numa mensagem) ou agente (`create_task`, ex.: chefe quebrando um pedido)                                                                                              |
| Concluir  | Só pela ferramenta `complete_task` com evidência por critério → `in_review`                                                                                                                                        |
| Verificar | Execução separada do **verificador** (padrão: bot do workspace; nunca na sessão do responsável) com `approve_task` / `reject_task`. Reprovar devolve ao responsável com o motivo                                   |
| Impedir   | `report_blocker` (motivo + o que precisa) → `blocked`, destaque e aviso a quem criou. Também automático: 3 reprovações, execução que falha de vez, ou turno que termina sem concluir nem impedir (após 1 lembrete) |
| Destravar | Pessoa comenta/responde na tarefa → volta a `in_progress` com o comentário                                                                                                                                         |
| Anti-loop | Subtarefas até profundidade 3 e 10 abertas por tarefa raiz                                                                                                                                                         |

## Entra

1. Dados: `tasks`, `task_events`, ligação de execuções e mensagens à tarefa.
2. Motor: execução de tarefa (prompt com tarefa e critérios), ferramentas `create_task`, `complete_task`,
   `report_blocker`, `approve_task`, `reject_task`, controle de término e verificação.
3. Servidor: API de tarefas e eventos em tempo real.
4. Web: painel de tarefas (geral e por canal), cartão da tarefa na conversa ao vivo, criar/transformar,
   comentar/destravar/cancelar, "minhas pendências".

## Fica para depois

Rotinas e webhooks, prazos e lembretes por data, outros cérebros, memória/skills, times, DMs.

## Pronto quando

- "Cria uma tarefa para o @revisor revisar o README com os critérios X e Y" → tarefa criada, revisor
  trabalha, conclui com evidência, Yardie verifica e aprova; o cartão mostra cada etapa ao vivo.
- Critério não atendido → verificador reprova, revisor corrige, aprovação na 2ª.
- Tarefa impossível → agente reporta impedimento; aparece em "minhas pendências"; ao comentar, retoma.
- Testes sem rede; teste real de ponta a ponta pelo orquestrador.
