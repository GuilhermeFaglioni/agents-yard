/** Textos da GUI-27: templates de agente, guia de primeiro uso e estados vazios. */
export const passo12onboarding = {
  'pt-BR': {
    tplOpen: 'Começar com um template',
    tplModalTitle: 'Novo agente a partir de um template',
    tplSteps: 'Etapas',
    tplStepChoose: 'Escolher',
    tplStepReview: 'Revisar e criar',
    tplStepOf: 'Passo {{n}} de 2 · {{name}}',
    tplChooseTitle: 'Escolha um ponto de partida',
    tplChooseHelp:
      'Cada template já vem com instruções, ferramentas, regras e objetivos de exemplo. Você revisa e muda tudo antes de criar.',
    tplListLabel: 'Templates de agente',
    tplCounts:
      'Ferramentas: {{tools}} · Regras: {{rules}} · Objetivos: {{goals}}',
    tplBlank: 'Começar do zero',
    tplBlankHelp: 'Abre o assistente completo, sem conteúdo de exemplo.',
    tplReviewTitle: 'Revise o agente {{name}}',
    tplReviewHelp:
      'Tudo aqui é exemplo: edite, apague ou acrescente. Dá para mudar de novo depois, no painel do agente.',
    tplNoSecrets:
      'Nenhum template pede senha, chave ou token. Conexões com outros serviços ficam para depois, em Configurações.',
    tplTools: 'Ferramentas',
    tplToolsHelp: 'O que o agente pode usar no computador dele.',
    tplRules: 'Regras',
    tplRulesHelp: 'Limites que o agente sempre respeita.',
    tplRuleLabel: 'Regra {{n}}',
    tplRuleRemove: 'Remover regra {{n}}',
    tplRuleAdd: 'Adicionar regra',
    tplGoals: 'Objetivos',
    tplGoalsHelp: 'O que importa agora para este agente.',
    tplGoalLabel: 'Objetivo {{n}}',
    tplGoalRemove: 'Remover objetivo {{n}}',
    tplGoalAdd: 'Adicionar objetivo',
    tplItemTooLong: 'Use no máximo 500 caracteres.',
    tplBack: 'Voltar',
    tplCreate: 'Criar agente',
    tplCreating: 'Criando…',
    tplCreated: '@{{handle}} criado com regras e objetivos de exemplo.',
    tplPartial:
      '@{{handle}} foi criado, mas {{count}} item(ns) de exemplo não foram salvos. Adicione pelo painel do agente.',
    guideTitle: 'Primeiros passos',
    guideHelp:
      'Quatro paradas para ver um pedido virar entrega. Dá para voltar aqui quando quiser, até dispensar.',
    guideStopsLabel: 'Paradas do primeiro uso',
    guideDismiss: 'Dispensar guia',
    guideDone: 'Feito',
    guideHere: 'Você está aqui',
    guideStep1Title: 'Crie um agente',
    guideStep1Body:
      'Comece por um template: ele já sabe o que fazer e você ajusta o que quiser.',
    guideStep1Member: 'Quem é dono do workspace cria os agentes.',
    guideStep1Action: 'Escolher template',
    guideStep2Title: 'Chame no canal com @',
    guideStep2Body:
      'Num canal, escreva @ e o nome do agente. Quem é mencionado responde; sem menção, o agente chefe do canal decide.',
    guideStep2Action: 'Abrir um canal',
    guideStep3Title: 'Dê uma tarefa',
    guideStep3Body:
      'Tarefa tem responsável e critério de pronto. Ela termina entregue ou com um impedimento explicado, nunca em silêncio.',
    guideStep3Action: 'Ver tarefas',
    guideStep4Title: 'Aprove quando pedir',
    guideStep4Body:
      'Quando o agente precisar fazer algo sensível, um pedido com diretório, motivo e risco aparece no canal. Você aprova ou nega.',
    guideStep4Action: 'Ir para o canal',
    agentsEmptyTemplateBody:
      'Escolha um template (Dev, Conteúdo e redes, Atendimento ou Pessoal) e crie o primeiro agente em poucos minutos.',
    channelHowTitle: 'Como funciona aqui',
    channelHowMention: 'Escreva @ e o nome de um agente para chamá-lo.',
    channelHowTask:
      'Crie uma tarefa quando o pedido tiver começo e fim: ela termina entregue ou com um impedimento.',
    channelHowApproval:
      'Quando um agente pedir permissão, o pedido com diretório, motivo e risco aparece aqui para você aprovar ou negar.',
    tasksEmptyHow:
      'Crie com “Nova tarefa” ou peça num canal. Toda tarefa termina de um de dois jeitos: entregue, com o critério cumprido, ou com um impedimento explicado.',
  },
  'en-US': {
    tplOpen: 'Start from a template',
    tplModalTitle: 'New agent from a template',
    tplSteps: 'Steps',
    tplStepChoose: 'Choose',
    tplStepReview: 'Review and create',
    tplStepOf: 'Step {{n}} of 2 · {{name}}',
    tplChooseTitle: 'Pick a starting point',
    tplChooseHelp:
      'Each template comes with sample instructions, tools, rules and goals. You review and change everything before creating.',
    tplListLabel: 'Agent templates',
    tplCounts: 'Tools: {{tools}} · Rules: {{rules}} · Goals: {{goals}}',
    tplBlank: 'Start from scratch',
    tplBlankHelp: 'Opens the full wizard, with no sample content.',
    tplReviewTitle: 'Review the {{name}} agent',
    tplReviewHelp:
      'Everything here is a sample: edit, delete or add. You can change it again later in the agent panel.',
    tplNoSecrets:
      'No template asks for a password, key or token. Connections to other services come later, in Settings.',
    tplTools: 'Tools',
    tplToolsHelp: 'What the agent can use on its own computer.',
    tplRules: 'Rules',
    tplRulesHelp: 'Limits the agent always respects.',
    tplRuleLabel: 'Rule {{n}}',
    tplRuleRemove: 'Remove rule {{n}}',
    tplRuleAdd: 'Add rule',
    tplGoals: 'Goals',
    tplGoalsHelp: 'What matters right now for this agent.',
    tplGoalLabel: 'Goal {{n}}',
    tplGoalRemove: 'Remove goal {{n}}',
    tplGoalAdd: 'Add goal',
    tplItemTooLong: 'Use at most 500 characters.',
    tplBack: 'Back',
    tplCreate: 'Create agent',
    tplCreating: 'Creating…',
    tplCreated: '@{{handle}} created with sample rules and goals.',
    tplPartial:
      '@{{handle}} was created, but {{count}} sample item(s) were not saved. Add them from the agent panel.',
    guideTitle: 'Getting started',
    guideHelp:
      'Four stops to watch a request become a delivery. Come back here any time until you dismiss it.',
    guideStopsLabel: 'Getting started stops',
    guideDismiss: 'Dismiss guide',
    guideDone: 'Done',
    guideHere: 'You are here',
    guideStep1Title: 'Create an agent',
    guideStep1Body:
      'Start from a template: it already knows what to do and you tweak whatever you like.',
    guideStep1Member: 'The workspace owner creates the agents.',
    guideStep1Action: 'Choose a template',
    guideStep2Title: 'Call it in a channel with @',
    guideStep2Body:
      "In a channel, type @ and the agent's name. Whoever is mentioned replies; with no mention, the channel's chief agent decides.",
    guideStep2Action: 'Open a channel',
    guideStep3Title: 'Give it a task',
    guideStep3Body:
      'A task has an owner and a definition of done. It ends delivered or with an explained blocker, never in silence.',
    guideStep3Action: 'See tasks',
    guideStep4Title: 'Approve when it asks',
    guideStep4Body:
      'When the agent needs to do something sensitive, a request with directory, reason and risk shows up in the channel. You approve or deny.',
    guideStep4Action: 'Go to the channel',
    agentsEmptyTemplateBody:
      'Pick a template (Dev, Content & social, Support or Personal) and create your first agent in a few minutes.',
    channelHowTitle: 'How it works here',
    channelHowMention: "Type @ and an agent's name to call it.",
    channelHowTask:
      'Create a task when the request has a start and an end: it ends delivered or with a blocker.',
    channelHowApproval:
      'When an agent asks for permission, the request with directory, reason and risk shows up here for you to approve or deny.',
    tasksEmptyHow:
      'Create one with “New task” or ask in a channel. Every task ends in one of two ways: delivered, with the criterion met, or with an explained blocker.',
  },
};
