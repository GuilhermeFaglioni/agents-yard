# Modo ensaio (GUI-53)

Rodar uma tarefa de agente ou um workflow de verdade (modelo, decisões, condições), sem nenhuma escrita
sair. No fim, um relatório lista cada escrita que teria acontecido.

## Requisitos

- R1. Tarefas e execuções de workflow têm a flag `rehearsal` (migração 0061). Tarefas criadas por passos de
  um workflow em ensaio, execuções filhas (Subworkflow, Para cada) e tarefas delegadas por um agente em
  ensaio herdam a flag.
- R2. A interceptação fica no Tool Gateway, o único caminho de ferramenta. Cada ferramenta é classificada como
  leitura ou escrita (`classifyRehearsalTool`). Leituras seguem o fluxo normal. Escritas não rodam: o
  gateway grava a escrita em `rehearsal_writes` e devolve um resultado simulado.
  - Ferramentas do Yard (`call`): leitura e controle da própria execução seguem reais (`recall`,
    `records_query`, `whatsapp_read_conversation`, `whatsapp_search`, `stay_silent`, `complete_task`,
    `report_blocker`, `submit_review`, `conversation_control`); as demais devolvem `isError: false` com o
    texto "Modo ensaio: ... não foi executada".
  - Ferramentas do runner (`permission`): `Read`, `Glob`, `Grep`, `LS`, `WebSearch`, `WebFetch`, `TodoWrite`
    são leitura. `Bash` é leitura só quando cada trecho é um utilitário de leitura conhecido (`cat`, `grep`,
    `ls`…, `pwd`, `git status|log|diff|show`) sem redirecionamento. O resto, incluindo toda ferramenta MCP
    sem classificação e `ask_user`, é escrita: a permissão é negada com a mensagem do ensaio.
- R3. Em ensaio, nenhum servidor MCP é tratado como confiável (todos passam pela permissão) e o modo YOLO
  não vale.
- R4. Workflow em ensaio: o nó Mensagem não envia (app nem WhatsApp), grava a escrita e segue com a saída
  `{ rehearsal: true, channel, to, text }`. O nó Aprovação não pede nada a ninguém: grava "teria pedido
  aprovação" e segue pela saída `approved`. Esperas por tempo terminam na hora.
- R5. Relatório: `getRehearsalReport` devolve as escritas de uma execução de workflow (incluindo as das
  tarefas dos passos e das execuções filhas) ou de uma tarefa (e das subtarefas), em ordem.
- R6. Gatilho de teste: `POST /workflows/:id/runs` aceita `rehearsal: true` e um `input` de exemplo;
  `POST /tasks` aceita `rehearsal: true`. A web tem "Ensaiar" no workflow, com payload de exemplo, mostra a
  marca "Ensaio" na execução e na tarefa, e a lista "O que teria acontecido".

## Critérios de aceite

- A1. Um workflow em ensaio que envia WhatsApp (nó Mensagem) e cujo agente tenta abrir PR (`Bash gh pr create`)
  não faz nenhum dos dois e lista ambos no relatório.
- A2. Ferramenta MCP sem classificação conta como escrita, mesmo de servidor confiável.
- A3. Leituras continuam reais (`Read`, `Bash cat`, `records_query`), então as decisões do agente batem com uma
  execução de verdade.
- A4. Ferramentas do Yard de escrita (`send_message`, `create_task`, `whatsapp_send_text`) não gravam nada além
  da escrita simulada e devolvem sucesso simulado.
- A5. Tarefas dos passos e execuções filhas herdam o ensaio; o nó Aprovação segue por `approved` sem pedido.
- A6. Rotas aceitam `rehearsal` e devolvem o relatório; execução normal não muda.
- A7. Web: botão "Ensaiar" com payload, marca "Ensaio" e lista do relatório na linha do tempo da execução.

## Fora

- Simular a resposta de uma ferramenta MCP com dados plausíveis (o agente recebe só o aviso do ensaio).
- Classificação de ferramentas MCP pela tela (todas contam como escrita até lá).
