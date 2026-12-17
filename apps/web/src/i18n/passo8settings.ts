/** Textos do redesenho de Configurações (passo 8, wireframe 08): navegação, cabeçalhos, tabelas e painel. */
export const passo8settings = {
  'pt-BR': {
    settingsGroupPersonal: 'Pessoal',
    settingsGroupWorkspace: 'Workspace',
    settingsGroupConnections: 'Conexões',
    settingsGeneral: 'Geral',
    settingsAppearanceIntro:
      'Como o Agents Yard se parece para você. A escolha vale só neste navegador.',
    settingsAccountIntro:
      'Seus dados, como vêm do login. Ainda não dá para editar aqui.',
    settingsGeneralIntro: 'Nome do workspace e quem faz parte dele.',
    settingsThemeNote:
      'Sistema segue o claro ou escuro do seu aparelho. O botão de tema no rodapé da lateral troca entre claro e escuro.',
    settingsOrgName: 'Nome da organização',
    settingsRole: 'Seu papel',
    settingsRoleHint: 'Só o dono cadastra skills, MCPs e CLIs.',
    settingsRoleOwner: 'dono',
    settingsRoleMember: 'membro',
    settingsBack: 'Voltar',
    settingsPanelClose: 'Fechar painel',
    settingsReadOnly:
      'Somente leitura — só o dono do workspace altera estes dados.',
    settingsDiscardTitle: 'Descartar alterações?',
    settingsDiscardBody:
      'Você alterou este item e ainda não salvou. Se fechar agora, as alterações se perdem.',
    mcpColName: 'MCP',
    skillColName: 'Skill',
    mcpColAuth: 'Autenticação',
    mcpColState: 'Estado',
    mcpLocalProcess: 'processo local',
    connColAgents: 'Agentes',
    cliColName: 'CLI',
    cliColVars: 'Variáveis',
    skillColScope: 'Escopo',
    skillColReach: 'Alcance',
    skillColFiles: 'Arquivos',
    skillsPromptNote:
      'Só o nome e a descrição entram sempre no prompt. As instruções completas são lidas quando o agente decide usar a skill.',
  },
  'en-US': {
    settingsGroupPersonal: 'Personal',
    settingsGroupWorkspace: 'Workspace',
    settingsGroupConnections: 'Connections',
    settingsGeneral: 'General',
    settingsAppearanceIntro:
      'How Agents Yard looks for you. The choice applies to this browser only.',
    settingsAccountIntro:
      'Your details, as they come from sign-in. They cannot be edited here yet.',
    settingsGeneralIntro: 'The workspace name and who belongs to it.',
    settingsThemeNote:
      "System follows your device's light or dark setting. The theme button in the sidebar footer switches between light and dark.",
    settingsOrgName: 'Organization name',
    settingsRole: 'Your role',
    settingsRoleHint: 'Only the owner adds skills, MCPs and CLIs.',
    settingsRoleOwner: 'owner',
    settingsRoleMember: 'member',
    settingsBack: 'Back',
    settingsPanelClose: 'Close panel',
    settingsReadOnly: 'Read only — only the workspace owner changes this data.',
    settingsDiscardTitle: 'Discard changes?',
    settingsDiscardBody:
      'You changed this item and have not saved yet. If you close now, the changes are lost.',
    mcpColName: 'MCP',
    skillColName: 'Skill',
    mcpColAuth: 'Authentication',
    mcpColState: 'State',
    mcpLocalProcess: 'local process',
    connColAgents: 'Agents',
    cliColName: 'CLI',
    cliColVars: 'Variables',
    skillColScope: 'Scope',
    skillColReach: 'Reach',
    skillColFiles: 'Files',
    skillsPromptNote:
      'Only the name and description are always in the prompt. The full instructions are read when the agent decides to use the skill.',
  },
} as const;
