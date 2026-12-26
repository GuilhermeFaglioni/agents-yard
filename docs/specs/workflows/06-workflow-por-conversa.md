# Workflow criado por conversa no chat (GUI-61)

Issue: GUI-61 · Roadmap: fase Próximo, item 5 · Base: motor (01), editor (02, 03) e nós (04, 05).

## Problema

Quase ninguém quer arrastar caixinhas. A pessoa escreve no chat o que quer ("quando chegar lead no WhatsApp,
classifica, se for quente me pede aprovação e responde, se não, volta em dois dias") e o bot do workspace monta o
grafo. Editar também é por conversa ("adiciona um passo que avisa no canal #vendas"), com a diferença entre a versão
atual e a proposta na tela. Publicar é sempre um clique de uma pessoa.

## Requisitos

- R1. O bot do workspace (`role = 'workspace_bot'`) ganha três ferramentas, fora de execuções `verify`:
  - `workflow_context`: catálogo de tipos de nó (campos, saídas e um exemplo), agentes da org, conectores ativos e
    workflows existentes; com `workflowId`, devolve também a definição publicada dele.
  - `workflow_draft`: cria um rascunho de workflow novo a partir de nome, pedido e definição.
  - `workflow_propose_change`: cria um rascunho de mudança de um workflow existente, guardando a versão de base.
- R2. As duas ferramentas de escrita só gravam rascunhos validados pelo mesmo `validateWorkflowDefinition` do editor e
  pela mesma checagem de agentes da org. Definição inválida devolve os erros para o bot corrigir e não grava nada.
- R3. Nenhuma ferramenta publica. O rascunho nunca vira workflow nem versão sem o clique de um owner na tela.
- R4. Tabela `workflow_drafts` (migração 0065): org, workflow (nulo para workflow novo), versão de base, nome, pedido,
  definição, estado (`pending`, `published`, `discarded`), agente que propôs, canal, versão publicada e datas.
- R5. Diferença entre versões (`diffWorkflowDefinitions`, no `protocol`): nós adicionados, removidos e alterados (com
  os campos que mudaram), ligações adicionadas e removidas, e gatilho alterado.
- R6. API: listar rascunhos pendentes, ler um rascunho (com a definição atual do workflow e a diferença), publicar e
  descartar. Publicar e descartar só o owner. Publicar uma mudança cuja versão de base não é mais a publicada devolve
  409, para não apagar uma edição feita no meio tempo.
- R7. Web: a página de Workflows lista os rascunhos pendentes; a página do rascunho mostra o desenho (canvas só de
  leitura no desktop, lista no celular), a diferença quando é mudança, e os botões Publicar e Descartar.
- R8. O bot responde no chat com o link do rascunho (`/workflows/drafts/:id`). Links relativos do markdown abrem na
  mesma aba.

## Critérios de aceite

- A1. `diffWorkflowDefinitions` aponta nós adicionados, removidos e alterados, ligações e gatilho; definições iguais
  dão diferença vazia.
- A2. `workflow_draft` com a definição do exemplo do lead grava um rascunho pendente com os nós Decidir (quente ou
  frio), Aprovação, Agente (responder) e Esperar (dois dias) e não cria workflow.
- A3. Definição inválida ou agente de outra org: a ferramenta devolve erro com os motivos e nada é gravado.
- A4. As ferramentas aparecem só para o bot do workspace e nunca em `verify`; um agente comum que as chama recebe erro.
- A5. `workflow_propose_change` grava o rascunho com a versão de base e devolve a diferença; a versão publicada não muda.
- A6. Publicar um rascunho novo cria o workflow; publicar uma mudança cria a versão seguinte; o rascunho fica
  `published` e não pode ser publicado de novo (409).
- A7. Descartar deixa o rascunho `discarded` e ele sai da lista de pendentes.
- A8. Mudança com versão de base desatualizada não publica (409).
- A9. `workflow_context` devolve o catálogo, os agentes e, com `workflowId`, a definição publicada.
- A10. Rotas: membro lê, só owner publica e descarta.
- A11. Web: a lista de Workflows mostra os rascunhos pendentes com link para o rascunho.
- A12. Web: a página do rascunho mostra o desenho, o pedido e a diferença; Publicar chama a API e leva ao workflow;
  Descartar chama a API.
- A13. Web: link relativo no markdown do chat abre na mesma aba; link externo continua em nova aba.

## Fora desta fatia

- Ensaio antes de publicar: depende do modo ensaio (GUI-53, em paralelo). A página do rascunho deixa o lugar do botão.
- Gatilho "mensagem recebida no WhatsApp": o motor só tem gatilho manual e agendado. O exemplo do lead usa gatilho
  manual com `input.contact` e `input.text`; o bot avisa que o início automático pelo WhatsApp ainda não existe.
- Edição do rascunho pela tela antes de publicar (hoje: pedir a mudança ao bot, ou publicar e editar no editor).
