/** Textos do passo 8: Configurações → MCPs/CLIs, Conexões do agente, aprovação de MCP e time Geral/Dev. */
export const passo8 = {
  'pt-BR': {
    settingsMcps: 'MCPs',
    settingsClis: 'CLIs',
    agentPanelConnections: 'Conexões',
    // segredos (comuns a MCP e CLI)
    secretSet: '•••• definido',
    secretSwap: 'Trocar',
    secretCancelSwap: 'Cancelar troca',
    secretName: 'Nome da variável',
    secretValue: 'Valor secreto',
    secretValuePlaceholder: 'valor secreto',
    secretAdd: 'Variável',
    secretRemove: 'Remover variável',
    secretRemoveNamed: 'Remover variável {{name}}',
    secretSwapNamed: 'Trocar valor de {{name}}',
    secretErrName:
      'Use letras, números e _, começando por letra ou _. Sem nomes repetidos.',
    secretErrValue:
      'Para alterar variáveis, informe o valor de todas (os valores salvos não voltam ao navegador).',
    secretsKeepNote:
      'Os valores ficam cifrados no servidor e nunca voltam para o navegador. Ao trocar ou adicionar uma variável, informe os valores de todas.',
    // MCP
    mcpIntro:
      'Servidores de ferramentas externas da organização. Cada agente escolhe quais usar.',
    mcpNew: 'Novo MCP',
    mcpNewTitle: 'Novo MCP',
    mcpOwnerOnly: 'Só o dono do workspace cadastra e edita MCPs.',
    mcpSecretsNote:
      'Segredos (cabeçalhos, variáveis, tokens) ficam cifrados no servidor e nunca voltam para o navegador — só “•••• definido”.',
    mcpEmptyTitle: 'Nenhum MCP ainda',
    mcpEmptyBody:
      'Um MCP dá ferramentas externas aos agentes (GitHub, Notion, arquivos…). Cadastre uma vez; cada agente escolhe se usa.',
    mcpEmptyOwner: 'Peça ao dono do workspace para cadastrar o primeiro MCP.',
    mcpLoadFailed: 'Não foi possível carregar os MCPs.',
    mcpName: 'Nome',
    mcpNamePlaceholder: 'ex.: GitHub',
    mcpNameHint:
      'Letras, números, ponto e hífen. Não pode ser “yard”. É como as ferramentas aparecem para o agente.',
    mcpType: 'Tipo',
    mcpTypeHttp: 'http (URL)',
    mcpTypeStdio: 'stdio (comando)',
    mcpUrl: 'URL do servidor',
    mcpCommand: 'Comando',
    mcpArgs: 'Argumentos',
    mcpEnvTitle: 'Variáveis de ambiente (secretas)',
    mcpAuth: 'Autenticação',
    mcpAuthNone: 'Nenhuma',
    mcpAuthHeader: 'Cabeçalho',
    mcpAuthOauth: 'OAuth',
    mcpHeaderName: 'Nome do cabeçalho',
    mcpHeaderValue: 'Valor (token ou chave)',
    mcpOauthInfo:
      'Depois de salvar, use Conectar e autorize no provedor. Usamos OAuth 2.1 com PKCE e registro automático do cliente. O token é guardado cifrado e renova sozinho.',
    mcpAdvanced: 'Avançado: servidor sem registro automático',
    mcpClientId: 'Client ID',
    mcpClientSecret: 'Client secret',
    mcpTrusted: 'Confiável',
    mcpTrustedHelp:
      'Ferramentas deste MCP rodam sem pedir aprovação. Use só em servidores que você controla.',
    mcpTrustedYes: 'confiável',
    mcpTrustedNo: 'pede aprovação',
    mcpCreate: 'Criar MCP',
    mcpCreateConnect: 'Criar e conectar',
    mcpConnect: 'Conectar',
    mcpReconnect: 'Reconectar',
    mcpStatusConnected: 'conectado',
    mcpStatusExpired: 'expirado',
    mcpStatusPending: 'aguardando autorização',
    mcpStatusDisconnected: 'não conectado',
    mcpConnectedBanner: 'Conectado · o token renova sozinho',
    mcpExpiredBanner:
      'Autorização expirada. Os agentes que usam este MCP ficam sem ele até reconectar.',
    mcpPendingBanner:
      'Aguardando você autorizar no provedor. Terminou? Esta tela atualiza sozinha.',
    mcpDisconnectedBanner:
      'Ainda não conectado. Use Conectar para autorizar no provedor.',
    mcpConnectFailed:
      'Não foi possível iniciar a autorização. Confira a URL e, se o servidor não tem registro automático, o client ID em Avançado.',
    mcpConnectOpened: 'Autorize na janela do provedor.',
    mcpErrName:
      'Nome inválido: letras, números, ponto e hífen; não pode ser “yard”.',
    mcpErrNameTaken: 'Já existe um MCP com esse nome.',
    mcpErrUrl: 'Informe uma URL http ou https.',
    mcpErrCommand: 'Informe o comando.',
    mcpErrHeader: 'Informe o nome e o valor do cabeçalho.',
    mcpErrHeaderName:
      'Nome de cabeçalho inválido: use letras, números e - _ . (sem espaços nem dois-pontos).',
    mcpCreated: 'MCP “{{name}}” criado',
    mcpSaved: 'MCP salvo',
    mcpSaveFailed: 'Não foi possível salvar o MCP.',
    mcpDeleted: 'MCP excluído',
    mcpDangerTitle: 'Excluir MCP',
    mcpDangerBody: 'Remove do cadastro e desliga em todos os agentes que usam.',
    mcpDelete: 'Excluir {{name}}',
    mcpDeleteTitle: 'Excluir “{{name}}”?',
    mcpDeleteBody: 'Não dá para desfazer. Os agentes perdem esse MCP.',
    mcpDeleteConfirm: 'Excluir MCP',
    mcpAuthLabel_none: 'sem auth',
    mcpAuthLabel_header: 'cabeçalho',
    mcpAuthLabel_oauth: 'OAuth',
    // CLI
    cliIntro:
      'Ferramentas de linha de comando autenticadas. O agente as roda pelo Bash.',
    cliNew: 'Nova CLI',
    cliNewTitle: 'Nova CLI',
    cliOwnerOnly: 'Só o dono do workspace cadastra e edita CLIs.',
    cliSecretsNote:
      'As credenciais só entram no processo da própria CLI, quando ela roda — o Bash do agente, o prompt e o navegador nunca as veem.',
    cliEmptyTitle: 'Nenhuma CLI ainda',
    cliEmptyBody:
      'Uma CLI (gh, vercel, aws…) deixa o agente rodar comandos já autenticados pelo Bash. Cadastre uma vez; cada agente escolhe se usa.',
    cliEmptyOwner: 'Peça ao dono do workspace para cadastrar a primeira CLI.',
    cliLoadFailed: 'Não foi possível carregar as CLIs.',
    cliName: 'Nome',
    cliNamePlaceholder: 'ex.: GitHub CLI',
    cliCommand: 'Comando',
    cliCommandHint:
      'Só o executável, sem argumentos. Verificamos se ele existe no computador do agente; se não existir, ainda dá para salvar.',
    cliDescription: 'Descrição de uso',
    cliDescriptionPlaceholder: 'Para que e quando o agente deve usar',
    cliDescriptionHint:
      'Entra no prompt: “CLIs disponíveis: {{command}} — …”. Escreva para o agente decidir.',
    cliVarsTitle: 'Variáveis secretas',
    cliTrustedHelp:
      'Comandos {{command}} … rodam sem pedir aprovação do Bash — só chamadas simples, sem && ; | ou redirecionamento.',
    cliCreate: 'Criar CLI',
    cliInstalled: 'instalada',
    cliMissing: 'não instalado',
    cliUnknown: 'não verificada',
    cliChecking: 'verificando…',
    cliMissingHint:
      'não encontrada no computador do runner — instale para usar',
    cliVars_one: '{{count}} variável',
    cliVars_other: '{{count}} variáveis',
    cliVerify: 'Verificar de novo',
    cliVerifyOn: 'no computador de @{{handle}}',
    cliNoMachine:
      'Nenhum agente com computador conectado para verificar o binário.',
    cliErrName: 'Informe o nome.',
    cliErrCommand:
      'Informe só o executável (letras, números, . _ + -), sem espaços nem operadores.',
    cliCreated: 'CLI “{{name}}” criada',
    cliSaved: 'CLI salva',
    cliSaveFailed: 'Não foi possível salvar a CLI.',
    cliErrNameTaken: 'Já existe uma CLI com esse nome.',
    cliDeleted: 'CLI excluída',
    cliDangerTitle: 'Excluir CLI',
    cliDangerBody: 'Remove do cadastro e desliga em todos os agentes que usam.',
    cliDelete: 'Excluir {{name}}',
    cliDeleteTitle: 'Excluir “{{name}}”?',
    cliDeleteBody: 'Não dá para desfazer. Os agentes perdem essa CLI.',
    cliDeleteConfirm: 'Excluir CLI',
    cliAgents: 'Agentes e CLIs',
    connAgentCount_one: '{{count}} agente',
    connAgentCount_other: '{{count}} agentes',
    // Conexões do agente
    connIntro:
      'Escolha o que {{name}} pode usar. O cadastro é da organização, em Configurações.',
    connMcpCount: 'MCPs · {{n}} de {{total}} ligados',
    connCliCount: 'CLIs · {{n}} de {{total}} ligadas',
    connTrustedHelpMcp:
      'Ferramentas de MCP pedem aprovação, exceto as de MCPs marcados como confiáveis.',
    connTrustedHelpCli:
      'CLIs usam o Bash: pedem a aprovação normal do Bash, exceto as marcadas como confiáveis (só chamadas simples ao executável cadastrado).',
    connReconnectLink: 'reconectar em Configurações',
    connReconnectHint: 'Autorização expirada — o dono precisa',
    connConnectHint:
      'Não conectado — o dono precisa conectar em Configurações.',
    connInstallHint: 'Instale {{command}} no computador do agente para usar.',
    connBashOff: 'CLIs rodam pelo Bash, que está desligado.',
    connBashOffLink: 'Ligar em Ferramentas',
    connSaved: 'Conexões salvas',
    connSaveFailed: 'Não foi possível salvar as conexões.',
    connLoadFailed: 'Não foi possível carregar as conexões.',
    connEmptyTitle: 'Nada cadastrado ainda',
    connEmptyBody:
      'MCPs e CLIs são cadastrados uma vez na organização e cada agente escolhe quais usar.',
    connManage: 'Gerenciar conexões',
    connViewAll: 'Ver todas as conexões',
    connOwnerEmpty: 'Peça ao dono do workspace para cadastrar MCPs e CLIs.',
    connSummary_none: 'nenhuma',
    // aprovação de MCP no chat
    approvalMcpBadge: 'MCP · {{server}}',
    approvalMcpMessage: 'Mensagem do servidor MCP',
    approvalMcpMessageByConnector: 'Mensagem escrita pelo conector',
    approvalMcpConnector: 'Conector MCP',
    approvalMcpTool: 'Ferramenta em execução',
    approvalMcpField: 'Campo',
    approvalMcpFieldTitle: 'Título do campo',
    approvalMcpFieldDescription: 'Descrição do campo',
    approvalMcpValueSent: 'Valor enviado se aprovada',
    approvalMcpQuestion: 'Pergunta do conector',
    approvalMcpCanceled:
      'Pedido cancelado pelo sistema antes de você poder responder.',
    approvalMcpBooleanYes: 'Sim',
    approvalMcpAllowOnce: 'Permitir uma vez',
    approvalMcpElicitationDetails:
      'Confirmação separada solicitada pelo servidor MCP; confiar no conector não aprova este pedido.',
    approvalMcpUrlUnsupported:
      'O servidor MCP pediu uma confirmação por URL. O Yard não abre esse endereço, então cancelou o pedido.',
    approvalMcpSchemaUnsupported:
      'O servidor MCP pediu campos que esta tela não consegue confirmar com segurança. O pedido foi cancelado.',
    approvalMcpMessageInvalid:
      'A mensagem do servidor MCP está vazia ou excede o limite. O pedido foi cancelado.',
    approvalMcpNotReceived:
      'A confirmação não chegou a uma resposta da pessoa. O pedido foi cancelado.',
    approvalMcpDuplicate:
      'O pedido de confirmação foi duplicado enquanto outro pedido do MCP aguardava resposta. O pedido duplicado foi cancelado.',
    approvalMcpLimit:
      'O limite de aprovações pendentes foi atingido. O pedido MCP foi cancelado.',
    approvalMcpDetails:
      'Servidor MCP: {{server}}. Ferramentas de MCP pedem aprovação por padrão. O dono pode marcar o MCP como confiável em',
    approvalMcpSettingsLink: 'Configurações → MCPs',
    // time Geral/Dev
    teamKind: 'Tipo',
    teamKindGeneral: 'Geral',
    teamKindDev: 'Dev',
    teamKindGeneralHelp:
      'Ambiente compartilhado: várias execuções ao mesmo tempo. O líder divide o trabalho por arquivo ou pasta.',
    teamKindDevHelp:
      'Um clone do repositório no ambiente; cada tarefa raiz ganha o próprio git worktree e a branch yard/<tarefa>.',
    teamKindImmutable: 'Definido na criação do time; não muda depois.',
    teamRepoUrl: 'URL do repositório',
    teamRepoUrlPlaceholder: 'https://github.com/org/repo.git',
    teamBaseBranch: 'Branch base',
    teamGitCredential: 'Credencial Git (repositório privado)',
    teamGitCredentialNone: 'Nenhuma (repositório público)',
    teamGitCredentialHelp:
      'Para repositório privado, escolha uma CLI cadastrada (ex.: gh). Ela é usada só no clone/fetch; o segredo não vai na URL nem no Bash do agente.',
    teamEnvInstructions: 'Instruções do ambiente',
    teamEnvInstructionsOptional: '(opcional)',
    teamEnvInstructionsHint:
      'Entram no prompt de quem roda neste time. Ex.: “repo em ./app; rode bun install só se o lockfile mudar”.',
    teamErrRepoUrl:
      'Informe a URL do repositório (http, https, ssh ou git, sem credenciais) para um time Dev.',
    teamErrBaseBranch: 'Informe uma branch base válida (ex.: main).',
    teamRepoHint:
      'Mudar a URL ou a branch vale só para tarefas novas; worktrees ativos mantêm o que capturaram ao iniciar.',
    teamRepoChangeWarn:
      'Atenção: a nova URL/branch vale só para tarefas novas. Tarefas em andamento continuam no código-base em que começaram.',
    teamEnvShared:
      'Time geral: execuções simultâneas no mesmo ambiente. O prompt do líder orienta a dividir o trabalho por arquivo ou pasta.',
    teamRepoTitle: 'Repositório',
    teamRepoBranchLabel: 'Branch base',
    teamRepoCloneLabel: 'Clone único',
    teamRepoUrlLabel: 'URL',
    teamRepoCredentialLabel: 'Credencial Git',
    teamWorktreesTitle: 'Worktrees ativos · {{count}}',
    teamWorktreesNone: 'Nenhuma tarefa ativa agora — nenhum worktree.',
    teamWorktreesHint:
      'Cada tarefa raiz ganha seu worktree. Ele é removido quando a tarefa conclui ou cancela; a branch fica.',
    teamEnvTitle: 'Instruções do ambiente',
    teamEnvironmentTitle: 'Ambiente',
    teamEnvNone: 'Nenhuma instrução. Vão no prompt de quem roda neste time.',
    teamDevOwnerOnly:
      'Só o dono do workspace altera o repositório e as instruções. Você vê, mas não altera.',
    teamOpenFiles: 'Ver arquivos do time',
    teamKindDevChip: '{{branch}}',
    teamCardEnvShared: 'ambiente compartilhado',
    teamCardWorktrees_one: '{{count}} worktree',
    teamCardWorktrees_other: '{{count}} worktrees',
  },
  'en-US': {
    settingsMcps: 'MCPs',
    settingsClis: 'CLIs',
    agentPanelConnections: 'Connections',
    secretSet: '•••• set',
    secretSwap: 'Replace',
    secretCancelSwap: 'Cancel replace',
    secretName: 'Variable name',
    secretValue: 'Secret value',
    secretValuePlaceholder: 'secret value',
    secretAdd: 'Variable',
    secretRemove: 'Remove variable',
    secretRemoveNamed: 'Remove variable {{name}}',
    secretSwapNamed: 'Replace value of {{name}}',
    secretErrName:
      'Use letters, digits and _, starting with a letter or _. No repeated names.',
    secretErrValue:
      'To change variables, enter the value of every one (saved values never come back to the browser).',
    secretsKeepNote:
      'Values are encrypted on the server and never come back to the browser. When you replace or add a variable, enter the values of all of them.',
    mcpIntro:
      'External tool servers for the organization. Each agent chooses which ones to use.',
    mcpNew: 'New MCP',
    mcpNewTitle: 'New MCP',
    mcpOwnerOnly: 'Only the workspace owner adds and edits MCPs.',
    mcpSecretsNote:
      'Secrets (headers, variables, tokens) are encrypted on the server and never return to the browser — only “•••• set”.',
    mcpEmptyTitle: 'No MCPs yet',
    mcpEmptyBody:
      'An MCP gives agents external tools (GitHub, Notion, files…). Register it once; each agent chooses whether to use it.',
    mcpEmptyOwner: 'Ask the workspace owner to add the first MCP.',
    mcpLoadFailed: 'Could not load MCPs.',
    mcpName: 'Name',
    mcpNamePlaceholder: 'e.g. GitHub',
    mcpNameHint:
      'Letters, digits, dot and hyphen. Cannot be “yard”. It is how the tools appear to the agent.',
    mcpType: 'Type',
    mcpTypeHttp: 'http (URL)',
    mcpTypeStdio: 'stdio (command)',
    mcpUrl: 'Server URL',
    mcpCommand: 'Command',
    mcpArgs: 'Arguments',
    mcpEnvTitle: 'Environment variables (secret)',
    mcpAuth: 'Authentication',
    mcpAuthNone: 'None',
    mcpAuthHeader: 'Header',
    mcpAuthOauth: 'OAuth',
    mcpHeaderName: 'Header name',
    mcpHeaderValue: 'Value (token or key)',
    mcpOauthInfo:
      'After saving, use Connect and authorize with the provider. We use OAuth 2.1 with PKCE and automatic client registration. The token is stored encrypted and renews itself.',
    mcpAdvanced: 'Advanced: server without automatic registration',
    mcpClientId: 'Client ID',
    mcpClientSecret: 'Client secret',
    mcpTrusted: 'Trusted',
    mcpTrustedHelp:
      'This MCP’s tools run without asking for approval. Use only on servers you control.',
    mcpTrustedYes: 'trusted',
    mcpTrustedNo: 'asks approval',
    mcpCreate: 'Create MCP',
    mcpCreateConnect: 'Create and connect',
    mcpConnect: 'Connect',
    mcpReconnect: 'Reconnect',
    mcpStatusConnected: 'connected',
    mcpStatusExpired: 'expired',
    mcpStatusPending: 'awaiting authorization',
    mcpStatusDisconnected: 'not connected',
    mcpConnectedBanner: 'Connected · the token renews itself',
    mcpExpiredBanner:
      'Authorization expired. Agents using this MCP lose it until you reconnect.',
    mcpPendingBanner:
      'Waiting for you to authorize with the provider. Done? This screen updates by itself.',
    mcpDisconnectedBanner:
      'Not connected yet. Use Connect to authorize with the provider.',
    mcpConnectFailed:
      'Could not start the authorization. Check the URL and, if the server has no automatic registration, the client ID under Advanced.',
    mcpConnectOpened: 'Authorize in the provider window.',
    mcpErrName:
      'Invalid name: letters, digits, dot and hyphen; cannot be “yard”.',
    mcpErrNameTaken: 'An MCP with that name already exists.',
    mcpErrUrl: 'Enter an http or https URL.',
    mcpErrCommand: 'Enter the command.',
    mcpErrHeader: 'Enter the header name and value.',
    mcpErrHeaderName:
      'Invalid header name: use letters, numbers and - _ . (no spaces or colons).',
    mcpCreated: 'MCP “{{name}}” created',
    mcpSaved: 'MCP saved',
    mcpSaveFailed: 'Could not save the MCP.',
    mcpDeleted: 'MCP deleted',
    mcpDangerTitle: 'Delete MCP',
    mcpDangerBody:
      'Removes it from the registry and turns it off for every agent using it.',
    mcpDelete: 'Delete {{name}}',
    mcpDeleteTitle: 'Delete “{{name}}”?',
    mcpDeleteBody: 'This cannot be undone. Agents lose this MCP.',
    mcpDeleteConfirm: 'Delete MCP',
    mcpAuthLabel_none: 'no auth',
    mcpAuthLabel_header: 'header',
    mcpAuthLabel_oauth: 'OAuth',
    cliIntro:
      'Authenticated command-line tools. The agent runs them through Bash.',
    cliNew: 'New CLI',
    cliNewTitle: 'New CLI',
    cliOwnerOnly: 'Only the workspace owner adds and edits CLIs.',
    cliSecretsNote:
      'Credentials only enter the CLI’s own process while it runs — the agent’s Bash, the prompt and the browser never see them.',
    cliEmptyTitle: 'No CLIs yet',
    cliEmptyBody:
      'A CLI (gh, vercel, aws…) lets the agent run already-authenticated commands through Bash. Register it once; each agent chooses whether to use it.',
    cliEmptyOwner: 'Ask the workspace owner to add the first CLI.',
    cliLoadFailed: 'Could not load CLIs.',
    cliName: 'Name',
    cliNamePlaceholder: 'e.g. GitHub CLI',
    cliCommand: 'Command',
    cliCommandHint:
      'Just the executable, no arguments. We check it exists on the agent’s computer; if it does not, you can still save.',
    cliDescription: 'Usage description',
    cliDescriptionPlaceholder: 'What the agent should use it for and when',
    cliDescriptionHint:
      'Goes in the prompt: “Available CLIs: {{command}} — …”. Write it so the agent can decide.',
    cliVarsTitle: 'Secret variables',
    cliTrustedHelp:
      '{{command}} … commands run without Bash approval — simple calls only, no && ; | or redirection.',
    cliCreate: 'Create CLI',
    cliInstalled: 'installed',
    cliMissing: 'not installed',
    cliUnknown: 'not checked',
    cliChecking: 'checking…',
    cliMissingHint: 'not found on the runner computer — install it to use it',
    cliVars_one: '{{count}} variable',
    cliVars_other: '{{count}} variables',
    cliVerify: 'Check again',
    cliVerifyOn: 'on @{{handle}}’s computer',
    cliNoMachine: 'No agent with a connected computer to check the binary.',
    cliErrName: 'Enter the name.',
    cliErrCommand:
      'Enter only the executable (letters, digits, . _ + -), with no spaces or operators.',
    cliCreated: 'CLI “{{name}}” created',
    cliSaved: 'CLI saved',
    cliSaveFailed: 'Could not save the CLI.',
    cliErrNameTaken: 'A CLI with that name already exists.',
    cliDeleted: 'CLI deleted',
    cliDangerTitle: 'Delete CLI',
    cliDangerBody:
      'Removes it from the registry and turns it off for every agent using it.',
    cliDelete: 'Delete {{name}}',
    cliDeleteTitle: 'Delete “{{name}}”?',
    cliDeleteBody: 'This cannot be undone. Agents lose this CLI.',
    cliDeleteConfirm: 'Delete CLI',
    cliAgents: 'Agents and CLIs',
    connAgentCount_one: '{{count}} agent',
    connAgentCount_other: '{{count}} agents',
    connIntro:
      'Choose what {{name}} can use. The registry belongs to the organization, in Settings.',
    connMcpCount: 'MCPs · {{n}} of {{total}} on',
    connCliCount: 'CLIs · {{n}} of {{total}} on',
    connTrustedHelpMcp:
      'MCP tools ask for approval, except those of MCPs marked as trusted.',
    connTrustedHelpCli:
      'CLIs use Bash: they ask for normal Bash approval, except trusted ones (simple calls to the registered executable only).',
    connReconnectLink: 'reconnect in Settings',
    connReconnectHint: 'Authorization expired — the owner needs to',
    connConnectHint:
      'Not connected — the owner needs to connect it in Settings.',
    connInstallHint: 'Install {{command}} on the agent’s computer to use it.',
    connBashOff: 'CLIs run through Bash, which is turned off.',
    connBashOffLink: 'Turn on in Tools',
    connSaved: 'Connections saved',
    connSaveFailed: 'Could not save the connections.',
    connLoadFailed: 'Could not load the connections.',
    connEmptyTitle: 'Nothing registered yet',
    connEmptyBody:
      'MCPs and CLIs are registered once in the organization and each agent chooses which to use.',
    connManage: 'Manage connections',
    connViewAll: 'See all connections',
    connOwnerEmpty: 'Ask the workspace owner to register MCPs and CLIs.',
    connSummary_none: 'none',
    approvalMcpBadge: 'MCP · {{server}}',
    approvalMcpMessage: 'MCP server message',
    approvalMcpMessageByConnector: 'Message written by the connector',
    approvalMcpConnector: 'MCP connector',
    approvalMcpTool: 'Tool in progress',
    approvalMcpField: 'Field',
    approvalMcpFieldTitle: 'Field title',
    approvalMcpFieldDescription: 'Field description',
    approvalMcpValueSent: 'Value sent if approved',
    approvalMcpQuestion: 'Connector question',
    approvalMcpCanceled:
      'Request canceled by the system before you could answer.',
    approvalMcpBooleanYes: 'Yes',
    approvalMcpAllowOnce: 'Allow once',
    approvalMcpElicitationDetails:
      'This is a separate confirmation requested by the MCP server. Trusting the connector does not approve it.',
    approvalMcpUrlUnsupported:
      'The MCP server requested URL confirmation. Agents Yard does not open that address, so the request was canceled.',
    approvalMcpSchemaUnsupported:
      'The MCP server requested fields this screen cannot confirm safely. The request was canceled.',
    approvalMcpMessageInvalid:
      'The MCP server message is empty or over the size limit. The request was canceled.',
    approvalMcpNotReceived:
      'The confirmation did not receive a response from the person. The request was canceled.',
    approvalMcpDuplicate:
      'The confirmation request was duplicated while another MCP request awaited a response. The duplicate request was canceled.',
    approvalMcpLimit:
      'The pending approval limit was reached. The MCP request was canceled.',
    approvalMcpDetails:
      'MCP server: {{server}}. MCP tools ask for approval by default. The owner can mark the MCP as trusted in',
    approvalMcpSettingsLink: 'Settings → MCPs',
    teamKind: 'Type',
    teamKindGeneral: 'General',
    teamKindDev: 'Dev',
    teamKindGeneralHelp:
      'Shared environment: several runs at the same time. The leader splits the work by file or folder.',
    teamKindDevHelp:
      'One clone of the repository in the environment; each root task gets its own git worktree and the branch yard/<task>.',
    teamKindImmutable:
      'Set when the team is created; it does not change later.',
    teamRepoUrl: 'Repository URL',
    teamRepoUrlPlaceholder: 'https://github.com/org/repo.git',
    teamBaseBranch: 'Base branch',
    teamGitCredential: 'Git credential (private repository)',
    teamGitCredentialNone: 'None (public repository)',
    teamGitCredentialHelp:
      'For a private repository, pick a registered CLI (e.g. gh). It is used only for clone/fetch; the secret never goes in the URL or the agent’s Bash.',
    teamEnvInstructions: 'Environment instructions',
    teamEnvInstructionsOptional: '(optional)',
    teamEnvInstructionsHint:
      'They go in the prompt of whoever runs in this team. E.g. “repo in ./app; run bun install only if the lockfile changed”.',
    teamErrRepoUrl:
      'Enter the repository URL (http, https, ssh or git, no credentials) for a Dev team.',
    teamErrBaseBranch: 'Enter a valid base branch (e.g. main).',
    teamRepoHint:
      'Changing the URL or branch only affects new tasks; active worktrees keep what they captured at start.',
    teamRepoChangeWarn:
      'Heads up: the new URL/branch only applies to new tasks. Tasks in progress stay on the code base they started from.',
    teamEnvShared:
      'General team: simultaneous runs in the same environment. The leader’s prompt guides splitting work by file or folder.',
    teamRepoTitle: 'Repository',
    teamRepoBranchLabel: 'Base branch',
    teamRepoCloneLabel: 'Single clone',
    teamRepoUrlLabel: 'URL',
    teamRepoCredentialLabel: 'Git credential',
    teamWorktreesTitle: 'Active worktrees · {{count}}',
    teamWorktreesNone: 'No active task right now — no worktree.',
    teamWorktreesHint:
      'Each root task gets its worktree. It is removed when the task completes or is canceled; the branch stays.',
    teamEnvTitle: 'Environment instructions',
    teamEnvironmentTitle: 'Environment',
    teamEnvNone:
      'No instructions. They go in the prompt of whoever runs in this team.',
    teamDevOwnerOnly:
      'Only the workspace owner changes the repository and instructions. You can see them but not change them.',
    teamOpenFiles: 'See team files',
    teamKindDevChip: '{{branch}}',
    teamCardEnvShared: 'shared environment',
    teamCardWorktrees_one: '{{count}} worktree',
    teamCardWorktrees_other: '{{count}} worktrees',
  },
} as const;
