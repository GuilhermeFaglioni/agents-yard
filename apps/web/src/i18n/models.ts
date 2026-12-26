/** Textos de Configurações > Modelos de IA e do provedor do agente (passo 15 · 02). */
export const models = {
  'pt-BR': {
    settingsModels: 'Modelos de IA',
    settingsModelsIntro: 'Provedores que a organização usa e quem usa cada um.',
    modelsOwnerOnly: 'Só o dono do workspace cadastra e edita provedores.',
    modelsLoadFailed: 'Não foi possível carregar os provedores.',
    modelsUsage: 'Quem usa',
    modelsAgents: 'Agentes',
    modelsAgentsHint:
      'Provedor padrão. Cada agente pode escolher outro no próprio perfil.',
    modelsMachine: 'Login do Claude no computador',
    modelsAgentsSaved: 'Provedor dos agentes salvo.',
    modelsSaveFailed: 'Não deu para salvar.',
    modelsDecision: 'Decisões entre agentes',
    modelsDecisionHint:
      'Escolhe quem fala em seguida e percebe quando a conversa chegou ao objetivo. Se falhar, valem as regras.',
    modelsConfigure: 'Configurar',
    modelsView: 'Ver',
    modelsWho: 'Quem decide',
    modelsRules: 'Só regras (rodízio)',
    modelsEnv: 'Padrão do servidor: {{name}}',
    modelsMinConfidence: 'Confiança mínima',
    modelsMinConfidenceHint:
      'De 0 a 1. Resposta abaixo disso é ignorada e valem as regras.',
    modelsTimeout: 'Tempo limite (ms)',
    modelsTimeoutHint: 'De 500 a 60000.',
    modelsDecisionSaved: 'Configuração das decisões salva.',
    modelsProviders: 'Provedores',
    modelsNew: 'Novo provedor',
    modelsCreate: 'Criar provedor',
    modelsColName: 'Provedor',
    modelsColUse: 'Serve para',
    modelsUseAgents: 'agentes',
    modelsUseDecisions: 'decisões',
    modelsAgentCount_zero: 'nenhum agente',
    modelsAgentCount_one: '{{count}} agente',
    modelsAgentCount_other: '{{count}} agentes',
    modelsNote:
      'As chaves ficam cifradas no servidor e nunca voltam para o navegador.',
    modelsEmptyTitle: 'Nenhum provedor ainda',
    modelsEmptyBody:
      'Os agentes usam o login do Claude no computador. Cadastre um provedor para usar chave de API, outra assinatura ou outro modelo.',
    modelsEmptyAsk:
      'Peça ao dono do workspace para cadastrar o primeiro provedor.',
    modelsKind: 'Tipo',
    modelsKind_anthropic: 'Anthropic (API)',
    modelsKind_claude_subscription: 'Assinatura do Claude',
    modelsKind_anthropic_compatible: 'Compatível com Anthropic',
    modelsKind_openai_compatible: 'Compatível com OpenAI',
    modelsKind_jev: 'Jev (TypeSafe)',
    modelsServesBoth: 'Serve para agentes e decisões.',
    modelsServesAgents: 'Serve só para agentes.',
    modelsServesDecisions:
      'Serve só para decisões: os agentes rodam no Claude Code, que não fala este protocolo.',
    modelsName: 'Nome',
    modelsKey: 'Chave',
    modelsKeyOptional: 'Chave (opcional)',
    modelsKeyNone: 'Sem chave',
    modelsKeyHint_anthropic:
      'Crie em platform.claude.com. O uso é cobrado por token.',
    modelsKeyHint_claude_subscription:
      'Rode "claude setup-token" num computador com a sua conta e cole aqui o resultado.',
    modelsKeyHint_deepseek: 'Crie em platform.deepseek.com.',
    modelsKeyHint_openrouter: 'Crie em openrouter.ai/settings/keys.',
    modelsKeyHint_anthropic_compatible: 'Deixe vazia se o servidor não pede.',
    modelsKeyHint_openai_compatible: 'Deixe vazia se o servidor não pede.',
    modelsKeyHint_jev: 'Crie na sua conta da TypeSafe.',
    modelsUrl: 'Endereço',
    modelsUrlHint_anthropic_compatible:
      'Sem "/v1/messages" no fim. Precisa ser https, menos na rede local.',
    modelsUrlHint_openai_compatible:
      'Até o "/v1". Precisa ser https, menos na rede local.',
    modelsUrlKey: 'Para trocar o endereço, informe a chave de novo.',
    modelsModel: 'Modelo padrão',
    modelsModelHint: 'O nome do modelo como o provedor escreve.',
    modelsModelOptional: 'Vazio usa o padrão.',
    modelsCostHint:
      'O custo destes turnos não entra em Custos nem nos orçamentos: o preço depende do provedor.',
    modelsTest: 'Testar conexão',
    modelsTestOk: 'Respondeu em {{ms}} ms.',
    modelsTestDecision:
      'Respondeu em {{ms}} ms: escolheu "{{answer}}" com confiança {{confidence}}.',
    modelsTest_http: 'O provedor recusou ({{status}}). {{detail}}',
    modelsTest_timeout: 'O provedor não respondeu a tempo.',
    modelsTest_network: 'Não deu para chegar ao endereço.',
    modelsTest_invalid_response:
      'Respondeu, mas não no formato esperado. Confira o endereço e o modelo.',
    modelsTest_private_address:
      'Endereço da rede local bloqueado. Para liberar, ligue MCP_ALLOW_PRIVATE_NETWORK=1 no servidor.',
    modelsTestSubscription:
      'A assinatura é conferida quando um agente roda com ela.',
    modelsCreated: 'Provedor criado.',
    modelsSaved: 'Provedor salvo.',
    modelsDeleted: 'Provedor excluído.',
    modelsDangerTitle: 'Excluir provedor',
    modelsDangerBody: 'Remove o cadastro e a chave.',
    modelsDelete: 'Excluir {{name}}',
    modelsDeleteTitle: 'Excluir “{{name}}”?',
    modelsDeleteBody_zero:
      'Nenhum agente usa este provedor. Não dá para desfazer.',
    modelsDeleteBody_one:
      '{{count}} agente usa este provedor e volta ao padrão. Não dá para desfazer.',
    modelsDeleteBody_other:
      '{{count}} agentes usam este provedor e voltam ao padrão. Não dá para desfazer.',
    modelsDeleteConfirm: 'Excluir',
    modelsErr_name_taken: 'Já existe um provedor com este nome.',
    modelsErr_key_required: 'Informe a chave.',
    modelsErr_invalid_url:
      'Endereço inválido. Use https (http só na rede local), sem usuário, senha ou parâmetros.',
    modelsErr_model_required: 'Informe o modelo.',
    modelsErr_key_unreadable:
      'A chave salva não pode ser lida. Informe a chave de novo.',
    agentProvider: 'Provedor',
    agentProviderDefault: 'Padrão da organização ({{name}})',
    agentProviderModelHint:
      'O modelo vem do provedor padrão. Escolha um provedor para mudar.',
    agentProviderGone: 'Este provedor foi excluído. Escolha outro.',
  },
  'en-US': {
    settingsModels: 'AI models',
    settingsModelsIntro:
      'Providers the organization uses and who uses each one.',
    modelsOwnerOnly: 'Only the workspace owner adds and edits providers.',
    modelsLoadFailed: 'Could not load the providers.',
    modelsUsage: 'Who uses it',
    modelsAgents: 'Agents',
    modelsAgentsHint:
      'Default provider. Each agent can pick another one in its profile.',
    modelsMachine: 'Claude login on the computer',
    modelsAgentsSaved: 'Agent provider saved.',
    modelsSaveFailed: 'Could not save.',
    modelsDecision: 'Decisions between agents',
    modelsDecisionHint:
      'Picks who speaks next and notices when the conversation met its goal. If it fails, the rules apply.',
    modelsConfigure: 'Configure',
    modelsView: 'View',
    modelsWho: 'Who decides',
    modelsRules: 'Rules only (round-robin)',
    modelsEnv: 'Server default: {{name}}',
    modelsMinConfidence: 'Minimum confidence',
    modelsMinConfidenceHint:
      'From 0 to 1. Answers below it are ignored and the rules apply.',
    modelsTimeout: 'Time limit (ms)',
    modelsTimeoutHint: 'From 500 to 60000.',
    modelsDecisionSaved: 'Decision settings saved.',
    modelsProviders: 'Providers',
    modelsNew: 'New provider',
    modelsCreate: 'Create provider',
    modelsColName: 'Provider',
    modelsColUse: 'Works for',
    modelsUseAgents: 'agents',
    modelsUseDecisions: 'decisions',
    modelsAgentCount_zero: 'no agents',
    modelsAgentCount_one: '{{count}} agent',
    modelsAgentCount_other: '{{count}} agents',
    modelsNote:
      'Keys are encrypted on the server and never come back to the browser.',
    modelsEmptyTitle: 'No providers yet',
    modelsEmptyBody:
      'Agents use the Claude login on the computer. Add a provider to use an API key, another subscription or another model.',
    modelsEmptyAsk: 'Ask the workspace owner to add the first provider.',
    modelsKind: 'Type',
    modelsKind_anthropic: 'Anthropic (API)',
    modelsKind_claude_subscription: 'Claude subscription',
    modelsKind_anthropic_compatible: 'Anthropic-compatible',
    modelsKind_openai_compatible: 'OpenAI-compatible',
    modelsKind_jev: 'Jev (TypeSafe)',
    modelsServesBoth: 'Works for agents and decisions.',
    modelsServesAgents: 'Works for agents only.',
    modelsServesDecisions:
      'Works for decisions only: agents run on Claude Code, which does not speak this protocol.',
    modelsName: 'Name',
    modelsKey: 'Key',
    modelsKeyOptional: 'Key (optional)',
    modelsKeyNone: 'No key',
    modelsKeyHint_anthropic:
      'Create it at platform.claude.com. Usage is billed per token.',
    modelsKeyHint_claude_subscription:
      'Run "claude setup-token" on a computer with your account and paste the result here.',
    modelsKeyHint_deepseek: 'Create it at platform.deepseek.com.',
    modelsKeyHint_openrouter: 'Create it at openrouter.ai/settings/keys.',
    modelsKeyHint_anthropic_compatible:
      'Leave it empty if the server does not ask for one.',
    modelsKeyHint_openai_compatible:
      'Leave it empty if the server does not ask for one.',
    modelsKeyHint_jev: 'Create it in your TypeSafe account.',
    modelsUrl: 'Address',
    modelsUrlHint_anthropic_compatible:
      'Without "/v1/messages" at the end. Must be https, except on the local network.',
    modelsUrlHint_openai_compatible:
      'Up to "/v1". Must be https, except on the local network.',
    modelsUrlKey: 'To change the address, enter the key again.',
    modelsModel: 'Default model',
    modelsModelHint: 'The model name exactly as the provider writes it.',
    modelsModelOptional: 'Empty uses the default.',
    modelsCostHint:
      'The cost of these turns is not counted in Costs or budgets: the price depends on the provider.',
    modelsTest: 'Test connection',
    modelsTestOk: 'Answered in {{ms}} ms.',
    modelsTestDecision:
      'Answered in {{ms}} ms: picked "{{answer}}" with confidence {{confidence}}.',
    modelsTest_http: 'The provider refused ({{status}}). {{detail}}',
    modelsTest_timeout: 'The provider did not answer in time.',
    modelsTest_network: 'Could not reach the address.',
    modelsTest_invalid_response:
      'It answered, but not in the expected format. Check the address and the model.',
    modelsTest_private_address:
      'Local network address blocked. To allow it, set MCP_ALLOW_PRIVATE_NETWORK=1 on the server.',
    modelsTestSubscription:
      'The subscription is checked when an agent runs with it.',
    modelsCreated: 'Provider created.',
    modelsSaved: 'Provider saved.',
    modelsDeleted: 'Provider deleted.',
    modelsDangerTitle: 'Delete provider',
    modelsDangerBody: 'Removes the entry and its key.',
    modelsDelete: 'Delete {{name}}',
    modelsDeleteTitle: 'Delete “{{name}}”?',
    modelsDeleteBody_zero:
      'No agent uses this provider. This cannot be undone.',
    modelsDeleteBody_one:
      '{{count}} agent uses this provider and goes back to the default. This cannot be undone.',
    modelsDeleteBody_other:
      '{{count}} agents use this provider and go back to the default. This cannot be undone.',
    modelsDeleteConfirm: 'Delete',
    modelsErr_name_taken: 'A provider with this name already exists.',
    modelsErr_key_required: 'Enter the key.',
    modelsErr_invalid_url:
      'Invalid address. Use https (http only on the local network), without user, password or parameters.',
    modelsErr_model_required: 'Enter the model.',
    modelsErr_key_unreadable: 'The saved key cannot be read. Enter it again.',
    agentProvider: 'Provider',
    agentProviderDefault: 'Organization default ({{name}})',
    agentProviderModelHint:
      'The model comes from the default provider. Pick a provider to change it.',
    agentProviderGone: 'This provider was deleted. Pick another one.',
  },
};
