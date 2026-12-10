/** Textos do passo 9 · fatia 05: Regras, "Lembrar como regra", Skills por agente e acompanhamento. */
export const passo9 = {
  'pt-BR': {
    // Regras
    agentPanelRules: 'Regras',
    rulesTitle: 'Regras que o agente deve seguir',
    rulesCount: '{{n}}/{{max}}',
    rulesHint:
      'Entram no prompt como “Regras que você deve seguir”. Diferente da memória livre: o agente não edita regras sozinho — só o dono ou quem as escreveu.',
    rulesEmptyTitle: 'Nenhuma regra ainda',
    rulesEmptyBody:
      'Regras são ordens suas que o agente sempre segue. Escreva uma aqui, ou marque “Lembrar como regra” ao negar uma aprovação.',
    rulesLoadFailed: 'Não foi possível carregar as regras.',
    rulesFull:
      'Limite de 50 regras atingido. Apague ou una regras para adicionar outra.',
    ruleNewLabel: 'Nova regra',
    ruleNewPlaceholder: 'ex.: Nunca faça deploy às sextas.',
    ruleAdd: 'Adicionar regra',
    ruleCounter: '{{n}}/500',
    ruleOver: '{{n}} caracteres acima do limite de 500',
    ruleControl:
      'Escreva em uma linha só, sem quebras de linha nem caracteres de controle.',
    ruleAdded: 'Regra adicionada',
    ruleUpdated: 'Regra atualizada',
    ruleDeleted: 'Regra apagada',
    ruleEdit: 'Editar',
    ruleEditAria: 'Editar regra: {{text}}',
    ruleEditLabel: 'Editar regra',
    ruleSave: 'Salvar regra',
    ruleDelete: 'Apagar',
    ruleDeleteAria: 'Apagar regra: {{text}}',
    ruleDeleteTitle: 'Apagar esta regra?',
    ruleDeleteBody:
      'O agente deixa de segui-la na próxima conversa. Não dá para desfazer.',
    ruleDeleteConfirm: 'Apagar regra',
    ruleForbidden: 'Só o dono ou quem escreveu a regra pode alterá-la.',
    ruleLimitReached: 'O agente já tem 50 regras.',
    ruleFailed: 'Não foi possível salvar a regra.',
    ruleAuthorUnknown: 'ex-membro',
    ruleSource_approval_denial: 'Aprovação negada',
    // Mensagem ou resposta do membro no chat e o formulário da aba usam o mesmo endpoint e a mesma origem.
    ruleSource_human_message: 'Conversa',
    ruleSource_add_rule: 'Pedido ao agente',
    ruleSource_tool: 'Pedido ao agente',
    // "Lembrar como regra"
    rememberRuleLabel: 'Lembrar como regra',
    rememberRuleHint:
      'O agente passa a seguir isto sempre, em toda conversa. Fica na aba Regras.',
    ruleDenyFieldLabel: 'Regra (editável)',
    ruleDenyPrefill: 'Não faça isto sem eu pedir: {{what}}',
    denyConfirm: 'Confirmar negação',
    ruleDenyCancel: 'Voltar',
    ruleRemembered: 'Regra salva para o agente.',
    ruleSeeRules: 'Ver regras',
    ruleFromAnswerSaved: 'Resposta enviada e regra salva.',
    ruleFromAnswerFailed:
      'A resposta foi enviada, mas não foi possível salvar a regra.',
    ruleFromAnswerLimit:
      'A resposta foi enviada, mas o agente já tem 50 regras: apague uma para salvar esta.',
    // Pedido add_rule
    addRuleBadge: 'Nova regra',
    addRuleHeading: 'Salvar regra para {{agent}}',
    addRuleNote:
      'Só vale se você aprovar. O texto abaixo é exatamente o que será salvo.',
    // Skills (aba do agente)
    skillModeUpload: 'Subir pasta ou .zip',
    skillModeEditor: 'Escrever SKILL.md',
    skillModeLabel: 'Como cadastrar',
    skillPickZip: 'Escolher arquivo .zip',
    skillPickFolder: 'Escolher pasta',
    skillUploadHint:
      'A pasta ou o .zip precisa ter um SKILL.md na raiz, com name (em minúsculas e hífens) e description.',
    skillMdLabel: 'SKILL.md',
    skillMdPlaceholder:
      '---\nname: minha-skill\ndescription: Uma frase dizendo quando o agente deve usar esta skill\n---\n# Passos\n1. …',
    skillErrFrontmatter:
      'O SKILL.md precisa começar com um bloco “---” com name (minúsculas e hífens) e description.',
    skillCreateAgent: 'Cadastrar e ligar',
    skillAgentLead:
      'Suba uma pasta ou .zip com a skill, ou escreva o SKILL.md. Ela já nasce ligada a este agente.',
    skillCreateAgentTitle: 'Nova skill para {{name}}',
    skillImporting: 'Importando…',
    skillImported: 'Skill “{{name}}” cadastrada e ligada.',
    skillImportFailed: 'A skill foi recusada.',
    skillCreateFailed: 'Não foi possível cadastrar a skill.',
    skillAgentsCount_one: '{{count}} agente',
    skillAgentsCount_other: '{{count}} agentes',
    apiErr_invalid_body:
      'O servidor recusou o conteúdo: confira os campos, os nomes e os caminhos dos arquivos.',
    apiErr_too_large: 'O conteúdo passa do tamanho permitido.',
    apiErr_not_found: 'Não encontrado: talvez já tenha sido apagado.',
    apiErr_forbidden: 'Você não tem permissão para isso.',
    apiErr_unknown: 'Algo deu errado. Tente de novo.',
    skillLinkOwnerNote: 'Só o dono liga skills e cadastra novas.',
    // Acompanhamento
    followUp_default: 'Padrão do responsável',
    followUp_live: 'Ao vivo',
    followUp_checkups: 'Check-ups',
    followUp_result_only: 'Só resultado',
    followUpEvery: 'A cada',
    followUpMinutes: '{{n}} min',
    followUpHint:
      'Ao vivo: cada passo aparece. Check-ups: um resumo periódico. Só resultado: apenas a mensagem final, impedimento ou aprovação. Aprovações sempre aparecem.',
    followUpAgentTitle: 'Acompanhamento padrão',
    followUpAgentLabel: 'Acompanhamento padrão do agente',
    followUpAgentHint:
      'Vale para as tarefas deste agente que não escolherem outro modo.',
    followUpTaskTitle: 'Acompanhamento',
    followUpTaskLabel: 'Como acompanhar esta tarefa',
    channelDisplayLabel: 'Como mostrar no canal',
    channelDisplay_running: 'Enquanto executa',
    channelDisplay_done: 'Só ao concluir',
    channelDisplay_message: 'Mensagem de conclusão',
    channelDisplay_hidden: 'Não mostrar',
    channelDisplayHint:
      'Impedimentos (aprovação, pergunta, bloqueio) aparecem sempre no canal.',
    followUpSaved: 'Acompanhamento salvo',
    followUpSaveFailed: 'Não foi possível salvar o acompanhamento.',
    followUpOwnerOnly: 'Só o dono altera o acompanhamento padrão.',
    followUpHiddenNote:
      'Acompanhamento reduzido: os passos intermediários ficam ocultos aqui, mas continuam completos em Atividade (execuções e passos).',
    followUpSilentLine:
      'Acompanhamento: só resultado — os passos ficam ocultos. Aprovações, impedimentos e a mensagem final continuam aparecendo.',
    followUpTaskRow: 'Acompanhamento',
    checkupBadge: 'check-up · a cada {{n}} min',
  },
  'en-US': {
    agentPanelRules: 'Rules',
    rulesTitle: 'Rules the agent must follow',
    rulesCount: '{{n}}/{{max}}',
    rulesHint:
      'They go into the prompt as “Rules you must follow”. Unlike free memory, the agent never edits rules — only the owner or whoever wrote them.',
    rulesEmptyTitle: 'No rules yet',
    rulesEmptyBody:
      'Rules are orders from you that the agent always follows. Write one here, or tick “Remember as a rule” when denying an approval.',
    rulesLoadFailed: 'Could not load the rules.',
    rulesFull: '50-rule limit reached. Delete or merge rules to add another.',
    ruleNewLabel: 'New rule',
    ruleNewPlaceholder: 'e.g. Never deploy on Fridays.',
    ruleAdd: 'Add rule',
    ruleCounter: '{{n}}/500',
    ruleOver: '{{n}} characters over the 500 limit',
    ruleControl:
      'Write it on a single line, without line breaks or control characters.',
    ruleAdded: 'Rule added',
    ruleUpdated: 'Rule updated',
    ruleDeleted: 'Rule deleted',
    ruleEdit: 'Edit',
    ruleEditAria: 'Edit rule: {{text}}',
    ruleEditLabel: 'Edit rule',
    ruleSave: 'Save rule',
    ruleDelete: 'Delete',
    ruleDeleteAria: 'Delete rule: {{text}}',
    ruleDeleteTitle: 'Delete this rule?',
    ruleDeleteBody:
      'The agent stops following it from the next conversation. This cannot be undone.',
    ruleDeleteConfirm: 'Delete rule',
    ruleForbidden: 'Only the owner or the rule’s author can change it.',
    ruleLimitReached: 'The agent already has 50 rules.',
    ruleFailed: 'Could not save the rule.',
    ruleAuthorUnknown: 'former member',
    ruleSource_approval_denial: 'Denied approval',
    ruleSource_human_message: 'Conversation',
    ruleSource_add_rule: 'Agent request',
    ruleSource_tool: 'Agent request',
    rememberRuleLabel: 'Remember as a rule',
    rememberRuleHint:
      'The agent will follow this in every conversation. It lives in the Rules tab.',
    ruleDenyFieldLabel: 'Rule (editable)',
    ruleDenyPrefill: 'Do not do this unless I ask: {{what}}',
    denyConfirm: 'Confirm denial',
    ruleDenyCancel: 'Back',
    ruleRemembered: 'Rule saved for the agent.',
    ruleSeeRules: 'See rules',
    ruleFromAnswerSaved: 'Answer sent and rule saved.',
    ruleFromAnswerFailed:
      'The answer was sent, but the rule could not be saved.',
    ruleFromAnswerLimit:
      'The answer was sent, but the agent already has 50 rules: delete one to save this.',
    addRuleBadge: 'New rule',
    addRuleHeading: 'Save rule for {{agent}}',
    addRuleNote:
      'Only applies if you approve. The text below is exactly what will be saved.',
    skillModeUpload: 'Upload folder or .zip',
    skillModeEditor: 'Write SKILL.md',
    skillModeLabel: 'How to add it',
    skillPickZip: 'Choose .zip file',
    skillPickFolder: 'Choose folder',
    skillUploadHint:
      'The folder or .zip needs a SKILL.md at its root, with a lowercase-hyphen name and a description.',
    skillMdLabel: 'SKILL.md',
    skillMdPlaceholder:
      '---\nname: my-skill\ndescription: One sentence on when the agent should use this skill\n---\n# Steps\n1. …',
    skillErrFrontmatter:
      'SKILL.md must start with a “---” block with name (lowercase and hyphens) and description.',
    skillCreateAgent: 'Add and link',
    skillAgentLead:
      'Upload a folder or .zip with the skill, or write the SKILL.md. It is linked to this agent from the start.',
    skillCreateAgentTitle: 'New skill for {{name}}',
    skillImporting: 'Importing…',
    skillImported: 'Skill “{{name}}” added and linked.',
    skillImportFailed: 'The skill was rejected.',
    skillCreateFailed: 'Could not add the skill.',
    skillAgentsCount_one: '{{count}} agent',
    skillAgentsCount_other: '{{count}} agents',
    apiErr_invalid_body:
      'The server rejected the content: check the fields, names and file paths.',
    apiErr_too_large: 'The content is over the allowed size.',
    apiErr_not_found: 'Not found: it may have been deleted already.',
    apiErr_forbidden: 'You are not allowed to do that.',
    apiErr_unknown: 'Something went wrong. Try again.',
    skillLinkOwnerNote: 'Only the owner links and adds skills.',
    followUp_default: 'Assignee default',
    followUp_live: 'Live',
    followUp_checkups: 'Check-ups',
    followUp_result_only: 'Result only',
    followUpEvery: 'Every',
    followUpMinutes: '{{n}} min',
    followUpHint:
      'Live: every step shows. Check-ups: a periodic summary. Result only: just the final message, blocker or approval. Approvals always show.',
    followUpAgentTitle: 'Default follow-up',
    followUpAgentLabel: 'Agent default follow-up',
    followUpAgentHint:
      'Applies to this agent’s tasks that do not pick another mode.',
    followUpTaskTitle: 'Follow-up',
    followUpTaskLabel: 'How to follow this task',
    channelDisplayLabel: 'How to show in the channel',
    channelDisplay_running: 'While running',
    channelDisplay_done: 'Only when done',
    channelDisplay_message: 'Completion message',
    channelDisplay_hidden: "Don't show",
    channelDisplayHint:
      'Blockers (approval, question, blocked) always appear in the channel.',
    followUpSaved: 'Follow-up saved',
    followUpSaveFailed: 'Could not save the follow-up.',
    followUpOwnerOnly: 'Only the owner changes the default follow-up.',
    followUpHiddenNote:
      'Reduced follow-up: intermediate steps are hidden here but stay complete under Activity (runs and steps).',
    followUpSilentLine:
      'Follow-up: result only — steps are hidden. Approvals, blockers and the final message still show.',
    followUpTaskRow: 'Follow-up',
    checkupBadge: 'check-up · every {{n}} min',
  },
} as const;
