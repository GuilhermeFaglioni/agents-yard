# Fatia 03 — Interface de tarefas (web)

**Dono:** front-end (Claude Sonnet 5.5). **Depende de:** contratos §5/§6 (começa com mocks/fake).
**Branch:** `passo-4-03-web`.

## Requisitos

- **R1** Página `/tasks` (colunas, abas, filtro) e painel da tarefa (critérios+evidência+veredito,
  linha do tempo, comentário, cancelar).
- **R2** Cartão da tarefa na conversa ancorado na mensagem `system` com `taskId`; blocos `task`/`verify`
  logo abaixo do cartão com selos; ordem estável ao vivo e na recarga (mesma regra estrutural do chat).
- **R3** "Nova tarefa" no canal e "Transformar em tarefa" no menu da mensagem (formulário com critérios editáveis).
- **R4** Eventos `task.updated`/`task.event` no cache; contagem de "Minhas pendências" na barra lateral.
- **R5** i18n PT-BR/EN-US; 360 px funcional; Markdown nas descrições/evidências (componente existente).

## Critérios de aceite

- **A1** Formulário valida título e 1–20 critérios; erro do servidor exibido.
- **A2** Cartão muda de status ao vivo com `task.updated`; `blocked` mostra motivo e chama atenção.
- **A3** Painel mostra evidência por critério e veredito (reprovados destacados).
- **A4** Ordem: cartão → blocos task/verify; igual ao vivo e na recarga.
- **A5** Comentário em tarefa `blocked` chama a API e o cartão volta a "em andamento" pelo evento.

## Verificação

`bun run typecheck && bun run lint && bun run test`; visual pelo orquestrador.
