# Passo 12 · Fatia 12 — Onboarding e templates de agentes (GUI-27)

## Objetivo

A pessoa cria o primeiro agente em poucos minutos a partir de um template (Dev, Conteúdo e redes,
Atendimento, Pessoal). Cada template já traz instruções, ferramentas, regras e objetivos de exemplo,
todos editáveis antes de criar. Um guia de primeiro uso e estados vazios úteis ensinam o fluxo do
produto: canal, menção, tarefa e aprovação.

Critério de pronto da issue: criar um agente por template em no máximo 3 passos; templates em PT-BR e
EN-US; nenhum template pede segredo; teste do fluxo completo.

## Fora de escopo

- **Template de time.** O produto tem times (`team`, com líder e tipo `dev`), mas um time exige agentes
  já existentes como líder e membros e, no tipo Dev, repositório e credencial de git. Um template de time
  que cria vários agentes e um time de uma vez não cabe com folga nesta fatia; fica para depois.
- Avatar, modelo, esforço, time e canais no fluxo de template: ficam no padrão (avatar automático pelo
  handle, modelo e esforço do CLI, sem time). Quem quiser escolher usa "Começar do zero" (assistente atual)
  ou muda depois no painel.
- Skills, MCPs, CLIs e conectores nos templates: todos dependem de cadastro e, muitas vezes, de credencial.
  Os templates usam só as ferramentas nativas (`TOOL_NAMES`), o que garante que nenhum pede segredo.
- Progresso do guia além do primeiro passo (menção, tarefa e aprovação feitas): não há dado barato para
  isso na tela de agentes; o guia mostra essas paradas como explicação com link.
- Mudanças no servidor e no engine.

## Decisões

- **Criação pelas rotas existentes, sem rota nova.** O cliente chama `POST /agents` (com `tools`, que o
  esquema do servidor já aceita), depois `POST /agents/:id/rules` para cada regra e
  `POST /agents/:id/goals` para cada objetivo, em sequência. Motivos: o conteúdo é editável no cliente, então
  uma rota de template teria de aceitar regras e objetivos arbitrários de qualquer jeito; as rotas atuais já
  validam (limite de 50 regras, 1 a 500 caracteres, sem caracteres de controle), checam permissão e publicam
  os eventos de tempo real; não há superfície nova de permissão para revisar. Custo aceito: não é atômico.
  Se uma regra ou objetivo falhar, o agente continua criado (mesmo padrão do avatar e do time no assistente
  atual), um aviso diz quantos itens não foram salvos e a pessoa adiciona pelo painel. Se o próprio agente
  falhar (`handle_taken`, por exemplo), nada mais é chamado.
- As regras criadas por essa rota ficam com `source = 'human_message'` e autor = quem criou, como uma regra
  escrita à mão no painel.
- **Língua do conteúdo:** o catálogo é bilíngue (cada template tem PT-BR e EN-US completos) e o rascunho usa a
  língua da interface no momento em que o template é escolhido (`en*` → EN-US, qualquer outra → PT-BR).
  Depois de criado, o conteúdo é texto comum do agente e não muda com a língua da interface.
- **Handle único:** o rascunho sugere o handle do template e, se já existir na org, acrescenta `_2`, `_3`…
  Se mesmo assim o servidor responder `handle_taken`, a revisão mostra o erro no campo e não cria nada.
- **Entrada separada do assistente atual.** "Novo agente" continua abrindo o assistente de 3 etapas
  (identidade, aparência, cérebro), sem mudança. O botão novo "Começar com um template" fica ao lado e é a
  ação primária do estado vazio e do guia. Isso mantém o assistente e o helper do E2E intactos e reduz
  conflito com outros PRs. `?new=template` abre o seletor (mesmo padrão de `?new=agent`).
- **Três passos:** (1) abrir o seletor, (2) escolher o template, (3) revisar e clicar "Criar agente". A tela de
  revisão já vem preenchida; editar é opcional.
- **Guia de primeiro uso** na página Agentes: cartão "Primeiros passos" com quatro paradas na linha (a
  assinatura do design): criar agente, chamar no canal com @, dar uma tarefa, aprovar quando pedir. Aparece
  enquanto a org não tem tarefas e o guia não foi dispensado. Dispensar grava
  `ay.onboarding.dismissed.<orgId>` no `localStorage`. A parada 1 fica feita quando há um agente comum
  (`role = 'agent'`; o bot do workspace criado pelo seed não conta); a parada atual é a primeira não feita.

## Requisitos

- R1 (catálogo): `apps/web/src/onboarding/templates.ts` exporta `AGENT_TEMPLATES` com os ids `dev`,
  `content`, `support` e `personal`, nessa ordem. Cada template tem `tools` (subconjunto de `TOOL_NAMES`) e
  conteúdo em `pt-BR` e `en-US`: `name`, `handle`, `description`, `instructions`, `rules[]`, `goals[]`.
- R2 (sem segredo): nenhum template tem campo de credencial (senha, token, chave, segredo, variável de
  ambiente, conector) e nenhum texto pede à pessoa que informe, cole ou digite uma senha, token, chave ou
  segredo. A tela de revisão não tem campo de senha.
- R3 (válido no servidor): handle casa `^[a-z0-9_]{2,32}$`; descrição até 280; instruções até 20 000; de 1 a 50
  regras, cada uma de 1 a 500 caracteres, sem caracteres de controle ou formatação (mesma regra do servidor);
  de 1 a 20 objetivos, cada um de 1 a 500 caracteres.
- R4 (rascunho): `templateLang(lng)` e `templateDraft(template, lang, takenHandles)` devolvem um rascunho
  editável na língua pedida, com handle único entre os handles já usados.
- R5 (seletor): o modal "Novo agente a partir de um template" tem duas telas. Escolher: os quatro templates
  (nome, descrição, contagem de ferramentas, regras e objetivos) e "Começar do zero", que fecha o seletor e abre
  o assistente atual. Revisar: nome, handle (sugerido pelo nome enquanto não for editado), descrição,
  instruções, ferramentas (caixas de seleção), regras e objetivos (editar, remover, adicionar). "Voltar" volta à
  escolha; "Criar agente" cria. A troca de tela leva o foco ao título da tela nova.
- R6 (criação): cria como descrito em Decisões. Linhas vazias de regra ou objetivo são ignoradas; texto acima de
  500 caracteres bloqueia a criação com erro no campo. Sucesso: fecha, avisa e abre o agente no painel.
  `handle_taken`: fica na revisão com o erro no handle. Falha parcial: avisa com a contagem.
- R7 (entradas): botão "Começar com um template" no cabeçalho (só dono), no estado vazio de agentes (ação
  primária, com "Começar do zero" ao lado) e no guia; `?new=template` abre o seletor para o dono.
- R8 (guia): cartão "Primeiros passos" na página Agentes, visível enquanto a org não tem tarefas e o guia não foi
  dispensado; quatro paradas com título, explicação e ação (escolher template, abrir um canal, ver tarefas,
  abrir um canal); a parada 1 é marcada feita quando há agentes; `aria-current="step"` na parada atual; para
  quem não é dono, a parada 1 explica que o dono cria os agentes e não tem botão; "Dispensar guia" esconde e
  lembra por org.
- R9 (estados vazios): estado vazio de agentes aponta para templates; canal vazio ganha "Como funciona aqui"
  (menção, tarefa, aprovação); quadro de tarefas sem nenhuma tarefa e sem filtro ativo (prop `emptyHint` do `TaskBoard`, ligada pela
  página quando não há filtro de responsável nem "minhas") mostra "Nenhuma tarefa ainda" com como criar e os
  dois finais válidos.
- R10 (i18n): textos novos em `apps/web/src/i18n/passo12onboarding.ts`, PT-BR e EN-US com as mesmas chaves.
- R11 (design e acessibilidade): estilos em `apps/web/src/onboarding.css` só com tokens `--ay-*`, sem hex,
  com `prefers-reduced-motion: reduce`; tudo operável por teclado (botões e campos nativos), rótulos em todos
  os campos, listas com nome acessível.

## Critérios de aceite

- A1 (R1): o catálogo tem exatamente `dev`, `content`, `support`, `personal`; cada um tem PT-BR e EN-US com
  todos os campos não vazios e textos diferentes entre as línguas.
- A2 (R2): nenhum template tem chave de credencial e nenhum texto pede segredo; `tools` só tem nomes de
  `TOOL_NAMES`.
- A3 (R3): todo template, nas duas línguas, passa nas regras de validação do servidor.
- A4 (R4): `templateLang('en-US')` → EN-US, `templateLang('pt-BR')` e desconhecida → PT-BR; com `dev` já usado o
  rascunho sugere `dev_2` (e `dev_3` se `dev_2` também estiver usado); o rascunho é uma cópia (mudar não altera
  o catálogo).
- A5 (R5, R6, R7): fluxo completo em 3 passos: clicar "Começar com um template", escolher Dev, clicar "Criar
  agente". `createAgent` recebe nome, handle, instruções e ferramentas do Dev; `createRule` é chamado uma vez por
  regra e `createGoal` uma vez por objetivo, na ordem; o modal fecha; aparece o aviso; o agente abre no painel e
  as abas Regras e Objetivos mostram os textos do template.
- A6 (R5, R6): editar antes de criar: mudar o nome (o handle acompanha), remover uma regra e adicionar um objetivo
  chega assim nas chamadas; a revisão não tem campo de senha; "Voltar" volta à escolha.
- A7 (R4, R5): com a interface em EN-US, a revisão mostra o conteúdo em inglês e o agente é criado com ele.
- A8 (R6): `handle_taken` mantém a revisão aberta com o erro e não cria regras nem objetivos; falha numa regra
  cria o agente e mostra o aviso de itens não salvos; regra com mais de 500 caracteres bloqueia com erro.
- A9 (R5, R7): "Começar do zero" abre o assistente atual; `?new=template` abre o seletor para o dono e não para
  quem não é dono; o estado vazio de agentes oferece os dois caminhos.
- A10 (R8): o guia aparece numa org sem tarefas com as quatro paradas; sem agentes (ou só com o bot do workspace) a parada 1 é a atual; com
  agentes a parada 1 está feita e a 2 é a atual; as ações chamam os callbacks; dispensar esconde e continua
  escondido ao montar de novo; com tarefas na org o guia não aparece.
- A11 (R9): canal vazio mostra as três dicas; quadro de tarefas sem tarefas e sem filtro mostra o título e a
  explicação; carregando ou com filtro, não.
- A12 (R10): PT-BR e EN-US de `passo12onboarding` têm as mesmas chaves e nenhum valor vazio.
- A13 (R11): `onboarding.css` não tem hex, usa tokens `--ay-` e tem bloco `prefers-reduced-motion: reduce`.

## Seams

- Catálogo: `apps/web/src/onboarding/templates.ts`; teste `templates.test.ts` ao lado.
- Seletor: `apps/web/src/components/TemplatePickerModal.tsx` (props `takenHandles`, `onSubmit(draft)`,
  `onBlank`, `onClose`).
- Guia: `apps/web/src/components/FirstUseGuide.tsx` (props `orgId`, `hasAgents`, `isOwner`, callbacks).
- Página: `apps/web/src/pages/AgentsPage.tsx` (`AgentsView` ganha `newKind: 'template'`, `onOpenTasks`,
  `onOpenChannels`); rota `/agents` aceita `new=template` em `router.tsx`.
- Estados vazios: `ChannelEmpty` em `pages/ChannelPage.tsx`, `TaskBoard` em `components/TaskBoard.tsx` (prop
  `emptyHint`), ligada em `pages/TasksPage.tsx`.
- API: `AgentInput.tools?` em `chat/api.ts`; o fake de `createAgent` respeita `tools`.
- Testes de tela em `apps/web/src/pages/passo12.onboarding.test.tsx` (fake do `createFakeChat`).
- E2E: `e2e/tests/` só se o Playwright rodar no ambiente (ver handoff: o Chromium não baixa aqui).
