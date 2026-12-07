/** Textos do passo 10 · fatia 04: navegador e desktop do agente (wireframe 11). */
export const passo10 = {
  'pt-BR': {
    agentPanelBrowser: 'Navegador e desktop',
    bdLoadFailed:
      'Não foi possível carregar as configurações de navegador e desktop.',
    bdOwnerOnly:
      'Só o dono do workspace liga ou desliga o navegador e o desktop.',
    bdBrowserTitle: 'Navegador',
    bdBrowserToggle: 'Permitir que {{name}} use um navegador',
    bdBrowserHint:
      'Chromium próprio no computador do runner, com perfil só dele. A sessão fecha após 10 min parada.',
    bdDesktopTitle: 'Desktop',
    bdDesktopToggle: 'Permitir que {{name}} controle o desktop',
    bdDesktopHint:
      'Usa a tela e o mouse do Mac do runner. Desligado por padrão. Cada sessão pede a aprovação do dono (15 min, 1 h ou fim da execução).',
    bdOn: 'Ligado',
    bdOff: 'Desligado',
    bdNoChromium: 'Chromium não instalado',
    bdNoChromiumBody:
      'O Chromium ainda não está instalado nesse computador. Rode `runner browser-install` e verifique de novo.',
    bdPermsMissingTag: 'Permissões faltando',
    bdUnsupportedTag: 'Sem suporte',
    bdUnsupported:
      'O computador do runner não é um Mac. O controle de desktop só funciona no macOS.',
    bdRunnerOffline:
      'O runner está off-line. Não dá para verificar permissões nem limpar o perfil.',
    bdRunnerState: 'Runner:',
    bdRunnerOnline: 'online · {{platform}}',
    bdRunnerOfflineShort: 'off-line',
    bdLoginsStrip:
      'Logins ficam salvos no perfil do agente. Você entra uma vez em “Assumir controle”. Senhas nunca passam pelo agente nem são gravadas pelo servidor.',
    bdDomainsTitle: 'Domínios permitidos',
    bdDomainsHint:
      'Navegar para outro domínio pede a sua aprovação. “Ações livres” dispensa aprovação para enviar formulários naquele domínio.',
    bdDomainInput: 'Novo domínio',
    bdDomainAdd: 'Adicionar',
    bdDomainInvalid: 'Domínio inválido. Use algo como exemplo.com.',
    bdDomainPublicSuffix:
      'Esse domínio é um sufixo público e não pode ser permitido inteiro.',
    bdDomainFree: 'ações livres',
    bdDomainFreeToggle: 'Ações livres em {{domain}}',
    bdRemove: 'Remover {{name}}',
    bdAppsTitle: 'Apps permitidos',
    bdAppsHint: 'Abrir qualquer outro app pede aprovação.',
    bdAppInput: 'Novo app',
    bdAppAdd: 'Adicionar app',
    bdAppUnknown:
      'App não reconhecido. Informe o bundle id (ex.: com.apple.Notes).',
    bdSaveFailed: 'Não foi possível salvar. Tente de novo.',
    bdProfileTitle: 'Perfil do navegador',
    bdProfileHint: 'Cookies e logins salvos. Última limpeza: {{when}}',
    bdResetNever: 'nunca',
    bdResetBtn: 'Limpar perfil…',
    bdResetTitle: 'Limpar o perfil do navegador?',
    bdResetBody:
      'Apaga cookies e logins salvos de {{name}}. Ele precisará entrar de novo nos sites. Não pode ser desfeito.',
    bdResetConfirm: 'Limpar perfil',
    bdResetDone: 'Perfil do navegador limpo.',
    bdErr_browser_session_active:
      '{{name}} está usando o navegador agora. Pare a execução e tente de novo.',
    bdErr_runner_offline:
      'O runner está off-line. Não dá para limpar o perfil agora.',
    bdErr_reset_in_progress: 'Já há uma limpeza em andamento.',
    bdErr_failed: 'Não foi possível limpar o perfil.',
    bdWarn_desktop_permissions_missing:
      'Desktop ligado, mas faltam permissões do macOS. Use “Como conceder”.',
    bdRiskStrip:
      'Com o desktop ligado, {{name}} pode ver tudo na tela. Atalhos perigosos, abrir o Spotlight e texto em terminal pedem aprovação do dono; ele nunca digita em campos de senha.',
    bdPermsTitle: 'Permissões do macOS',
    bdPermAccessibility: 'Acessibilidade',
    bdPermAccessibilityHint: 'Necessária para clicar e digitar',
    bdPermScreen: 'Gravação de Tela',
    bdPermScreenHint: 'Necessária para ver a tela',
    bdPermGranted: 'Concedida',
    bdPermMissing: 'Falta conceder',
    bdHowTo: 'Como conceder',
    bdHowInstall: 'Como instalar',
    bdRecheck: 'Verificar de novo',
    bdGuideTitle: 'Configurar o runner no Mac',
    bdGuideIntro:
      'O Agents Yard só explica; quem concede é você, nos Ajustes do Sistema.',
    bdGuideStep1: '1 · Instalar o Chromium (uma vez)',
    bdGuideStep2: '2 · Permissões do macOS',
    bdGuideHostNote:
      'O macOS concede ao app que inicia o runner: o Terminal/iTerm onde ele roda ou, se rodar por launchd, o binário do runner.',
    bdGuideHostApp: 'App detectado:',
    bdGuideA:
      'Ajustes do Sistema → Privacidade e Segurança → Acessibilidade: ligue esse app.',
    bdGuideB: 'Gravação de Tela e Áudio do Sistema: ligue o mesmo app.',
    bdGuideC: 'Reinicie o runner se o macOS pedir.',
    bdGuideD: 'Volte aqui e toque em Verificar de novo.',
    bdOpenAccessibility: 'Abrir Acessibilidade ↗',
    bdOpenScreen: 'Abrir Gravação de Tela ↗',

    agentPanelScreen: 'Tela',
    scrKinds: 'Sessões',
    scrKindBrowser: 'Navegador',
    scrKindDesktop: 'Desktop',
    scrLiveAlt: 'Imagem ao vivo da tela de {{name}}',
    scrWaitingFrame: 'Aguardando a primeira imagem…',
    scrSensitive:
      'Campo sensível em foco: a imagem fica oculta enquanto alguém digita.',
    scrTake: 'Assumir controle',
    scrRelease: 'Devolver ao agente',
    scrMinimize: 'Minimizar tela',
    scrExpand: 'Ampliar tela',
    scrStop: 'Parar',
    scrWatchOnly:
      'Você só acompanha: assumir e parar são do dono e de quem iniciou a execução.',
    scrWatching:
      'Você só assiste. Para entrar numa conta, use Assumir controle.',
    scrNotRecorded:
      'O agente está pausado. Seu mouse e teclado vão para a tela. O que você digita, inclusive senhas, não é gravado.',
    scrAgentControls: 'Agente controla',
    scrYouControl: 'Você controla',
    scrErr_taken:
      '{{name}} já está controlando a tela. Peça a ela para devolver ao agente.',
    scrErr_forbidden:
      'Só o dono e quem iniciou a execução podem assumir ou parar.',
    scrErr_gone: 'Essa sessão já terminou.',
    scrErr_failed: 'Não foi possível concluir a ação. Tente de novo.',
    scrTakenUnknown: 'Outra pessoa',
    scrAutoReleased:
      'Sua conexão caiu por mais de 30 s. O controle foi devolvido a {{name}} automaticamente.',
    scrHelpTitle: '{{name}} pede ajuda',
    scrUntrusted: 'Motivo escrito pelo agente (não confiável):',
    scrHelpTimeoutTitle: 'O pedido de ajuda de {{name}} expirou',
    scrHelpTimeoutBody:
      'Ninguém assumiu em 30 min. A execução falhou ({{code}}) e o navegador foi fechado.',
    scrNoSessionTitle: 'Sem sessão ativa',
    scrNoSessionBody:
      'A tela aparece aqui quando o agente abrir o navegador ou o desktop.',
    scrExpiring: 'Sessão expirando',
    scrExpired:
      'A sessão de desktop expirou. Para continuar, {{name}} precisa pedir uma nova aprovação.',
    scrPermRevoked:
      'A permissão do macOS foi revogada. A sessão de desktop terminou.',
    scrDesktopHidden: 'Tela do desktop oculta',
    scrSubErr_viewer_limit:
      'O limite de 4 pessoas vendo esta tela foi atingido.',
    scrSubErr_screen_forbidden: 'Você não tem acesso a esta tela.',
    scrSubErr_other: 'Não foi possível conectar à tela ao vivo.',
    scrFpsWatch: '~2 fps',
    scrFpsControl: 'até 10 fps',
    scrOtherControls: '{{name}} controla',
    scrOtherHint:
      '{{name}} controla a tela e navega por ela. Você só acompanha.',
    scrPaused: '{{name}} está pausado',
    scrFullLabel: 'Tela ampliada de {{name}}',
    scrWatchingBrowser:
      'Você só assiste. Para navegar ou entrar numa conta, use Assumir controle.',
    scrNotRecordedBar:
      'O que você digita na barra de endereço também não vai para a página.',
    scrFootBrowser:
      'O que você digita na barra de endereço não vai para a página. O que você digita não é gravado.',
    scrFootDesktop:
      'Seu mouse e teclado vão para o desktop. O que você digita não é gravado.',
    scrNavGroup: 'Navegação do navegador de {{name}}',
    scrNavTabs: 'Abas',
    scrNavNewTab: 'Nova aba',
    scrNavCloseTab: 'Fechar aba {{title}}',
    scrNavBack: 'Voltar',
    scrNavForward: 'Avançar',
    scrNavReload: 'Recarregar',
    scrNavAddress: 'Endereço',
    scrNavReadOnly: 'Só leitura',
    scrNavDismiss: 'Dispensar erro',
    scrNavErr_domain_not_allowed: 'Domínio fora da lista permitida',
    scrNavErr_invalid_url: 'Endereço inválido. Use http ou https.',
    scrNavErr_tab_not_found: 'Aba não encontrada. Ela já foi fechada.',
    scrNavErr_last_tab: 'Não dá para fechar a última aba',
    scrNavErr_tab_limit: 'Limite de abas atingido. Feche uma para abrir outra.',

    desktopApprovalReview: 'Analisar pedido',
    desktopApprovalTitle: '{{name}} quer controlar o desktop',
    desktopApprovalWarn:
      'Ele poderá ver a tela do Mac, mover o mouse e digitar. Você acompanha ao vivo e pode parar a qualquer momento. Senhas nunca são digitadas pelo agente.',
    desktopDangerTitle: '{{name}} quer fazer uma ação perigosa',
    desktopDangerNote:
      'A aprovação vale só para esta ação. Não há duração a escolher.',
    desktopOwnerOnly: 'Só o dono do workspace decide esta aprovação.',
    desktopApproveAction: 'Aprovar esta ação',
    scrReasonUntrusted: 'Motivo escrito pelo agente (texto não confiável):',
    validityLegend: 'Por quanto tempo?',
    validity_15m: '15 minutos',
    validity_1h: '1 hora',
    validity_run: 'Até o fim da execução',
    validityPreselected: 'Pré-selecionado',
    validityRunHint: 'Termina junto com a execução, com ou sem tarefa',
    approvalBrowserBadge: 'Navegador',
    approvalDesktopBadge: 'Desktop',

    deskBarText: '{{name}} controlando o desktop',
    deskBarStop: 'Parar',
    deskBarStopAria: 'Parar {{name}}',
    deskBarExpiring: 'expira em ≤ 60 s',
    deskBarRemaining: '{{time}} restantes',
    deskBarUntilRunEnds: 'até o fim da execução',

    evidenceLabel_browser: 'Captura do navegador',
    evidenceLabel_desktop: 'Captura do desktop',
    evidenceAlt_browser: 'Captura da tela do navegador',
    evidenceAlt_desktop: 'Captura da tela do desktop',
    evidenceDesktopHidden:
      'Captura do desktop visível só ao dono, a quem iniciou e ao controlador',
  },
  'en-US': {
    agentPanelBrowser: 'Browser & desktop',
    bdLoadFailed: 'Could not load the browser and desktop settings.',
    bdOwnerOnly:
      'Only the workspace owner turns the browser and desktop on or off.',
    bdBrowserTitle: 'Browser',
    bdBrowserToggle: 'Let {{name}} use a browser',
    bdBrowserHint:
      "Its own Chromium on the runner's computer, with a private profile. The session closes after 10 idle minutes.",
    bdDesktopTitle: 'Desktop',
    bdDesktopToggle: 'Let {{name}} control the desktop',
    bdDesktopHint:
      "Uses the runner Mac's screen and mouse. Off by default. Each session needs the owner's approval (15 min, 1 h or until the run ends).",
    bdOn: 'On',
    bdOff: 'Off',
    bdNoChromium: 'Chromium not installed',
    bdNoChromiumBody:
      'Chromium is not installed on that computer yet. Run `runner browser-install` and check again.',
    bdPermsMissingTag: 'Permissions missing',
    bdUnsupportedTag: 'Unsupported',
    bdUnsupported:
      "The runner's computer is not a Mac. Desktop control only works on macOS.",
    bdRunnerOffline:
      'The runner is offline. Permissions cannot be checked and the profile cannot be cleared.',
    bdRunnerState: 'Runner:',
    bdRunnerOnline: 'online · {{platform}}',
    bdRunnerOfflineShort: 'offline',
    bdLoginsStrip:
      'Logins are kept in the agent profile. You sign in once with “Take control”. Passwords never go through the agent or get stored by the server.',
    bdDomainsTitle: 'Allowed domains',
    bdDomainsHint:
      'Browsing to another domain needs your approval. “Free actions” skips approval for form submissions on that domain.',
    bdDomainInput: 'New domain',
    bdDomainAdd: 'Add',
    bdDomainInvalid: 'Invalid domain. Use something like example.com.',
    bdDomainPublicSuffix:
      'That domain is a public suffix and cannot be allowed as a whole.',
    bdDomainFree: 'free actions',
    bdDomainFreeToggle: 'Free actions on {{domain}}',
    bdRemove: 'Remove {{name}}',
    bdAppsTitle: 'Allowed apps',
    bdAppsHint: 'Opening any other app needs approval.',
    bdAppInput: 'New app',
    bdAppAdd: 'Add app',
    bdAppUnknown:
      'App not recognized. Enter the bundle id (e.g. com.apple.Notes).',
    bdSaveFailed: 'Could not save. Try again.',
    bdProfileTitle: 'Browser profile',
    bdProfileHint: 'Saved cookies and logins. Last cleared: {{when}}',
    bdResetNever: 'never',
    bdResetBtn: 'Clear profile…',
    bdResetTitle: 'Clear the browser profile?',
    bdResetBody:
      "Deletes {{name}}'s saved cookies and logins. It will need to sign in again. This cannot be undone.",
    bdResetConfirm: 'Clear profile',
    bdResetDone: 'Browser profile cleared.',
    bdErr_browser_session_active:
      '{{name}} is using the browser right now. Stop the run and try again.',
    bdErr_runner_offline:
      'The runner is offline. The profile cannot be cleared now.',
    bdErr_reset_in_progress: 'A clear is already in progress.',
    bdErr_failed: 'Could not clear the profile.',
    bdWarn_desktop_permissions_missing:
      'Desktop is on, but macOS permissions are missing. Use “How to grant”.',
    bdRiskStrip:
      'With the desktop on, {{name}} can see everything on screen. Dangerous shortcuts, Spotlight and terminal text need the owner’s approval; it never types in password fields.',
    bdPermsTitle: 'macOS permissions',
    bdPermAccessibility: 'Accessibility',
    bdPermAccessibilityHint: 'Needed to click and type',
    bdPermScreen: 'Screen Recording',
    bdPermScreenHint: 'Needed to see the screen',
    bdPermGranted: 'Granted',
    bdPermMissing: 'Not granted',
    bdHowTo: 'How to grant',
    bdHowInstall: 'How to install',
    bdRecheck: 'Check again',
    bdGuideTitle: 'Set up the runner on the Mac',
    bdGuideIntro:
      'Agents Yard only explains; you grant access in System Settings.',
    bdGuideStep1: '1 · Install Chromium (once)',
    bdGuideStep2: '2 · macOS permissions',
    bdGuideHostNote:
      'macOS grants access to the app that starts the runner: the Terminal/iTerm it runs in or, under launchd, the runner binary.',
    bdGuideHostApp: 'Detected app:',
    bdGuideA:
      'System Settings → Privacy & Security → Accessibility: turn that app on.',
    bdGuideB: 'Screen & System Audio Recording: turn the same app on.',
    bdGuideC: 'Restart the runner if macOS asks.',
    bdGuideD: 'Come back here and press Check again.',
    bdOpenAccessibility: 'Open Accessibility ↗',
    bdOpenScreen: 'Open Screen Recording ↗',

    agentPanelScreen: 'Screen',
    scrKinds: 'Sessions',
    scrKindBrowser: 'Browser',
    scrKindDesktop: 'Desktop',
    scrLiveAlt: "Live image of {{name}}'s screen",
    scrWaitingFrame: 'Waiting for the first image…',
    scrSensitive:
      'A sensitive field has focus: the image is hidden while someone types.',
    scrTake: 'Take control',
    scrRelease: 'Hand back to the agent',
    scrMinimize: 'Minimize screen',
    scrExpand: 'Enlarge screen',
    scrStop: 'Stop',
    scrWatchOnly:
      'You are only watching: taking control and stopping are for the owner and whoever started the run.',
    scrWatching:
      'You are only watching. To sign in to an account, use Take control.',
    scrNotRecorded:
      'The agent is paused. Your mouse and keyboard go to the screen. What you type, passwords included, is not recorded.',
    scrAgentControls: 'Agent in control',
    scrYouControl: 'You are in control',
    scrErr_taken:
      '{{name}} is already controlling the screen. Ask them to hand it back to the agent.',
    scrErr_forbidden:
      'Only the owner and whoever started the run can take control or stop.',
    scrErr_gone: 'That session has already ended.',
    scrErr_failed: 'Could not complete the action. Try again.',
    scrTakenUnknown: 'Someone else',
    scrAutoReleased:
      'Your connection dropped for over 30 s. Control was handed back to {{name}} automatically.',
    scrHelpTitle: '{{name}} is asking for help',
    scrUntrusted: 'Reason written by the agent (untrusted):',
    scrHelpTimeoutTitle: "{{name}}'s help request expired",
    scrHelpTimeoutBody:
      'Nobody took over in 30 min. The run failed ({{code}}) and the browser was closed.',
    scrNoSessionTitle: 'No active session',
    scrNoSessionBody:
      'The screen shows up here when the agent opens the browser or the desktop.',
    scrExpiring: 'Session expiring',
    scrExpired:
      'The desktop session expired. To continue, {{name}} must ask for a new approval.',
    scrPermRevoked:
      'The macOS permission was revoked. The desktop session ended.',
    scrDesktopHidden: 'Desktop screen hidden',
    scrSubErr_viewer_limit:
      'The limit of 4 viewers for this screen was reached.',
    scrSubErr_screen_forbidden: 'You do not have access to this screen.',
    scrSubErr_other: 'Could not connect to the live screen.',
    scrFpsWatch: '~2 fps',
    scrFpsControl: 'up to 10 fps',
    scrOtherControls: '{{name}} is in control',
    scrOtherHint:
      '{{name}} controls the screen and browses on it. You are only watching.',
    scrPaused: '{{name}} is paused',
    scrFullLabel: 'Enlarged screen of {{name}}',
    scrWatchingBrowser:
      'You are only watching. To browse or sign in to an account, use Take control.',
    scrNotRecordedBar:
      'What you type in the address bar does not go to the page either.',
    scrFootBrowser:
      'What you type in the address bar does not go to the page. What you type is not recorded.',
    scrFootDesktop:
      'Your mouse and keyboard go to the desktop. What you type is not recorded.',
    scrNavGroup: 'Browser navigation of {{name}}',
    scrNavTabs: 'Tabs',
    scrNavNewTab: 'New tab',
    scrNavCloseTab: 'Close tab {{title}}',
    scrNavBack: 'Back',
    scrNavForward: 'Forward',
    scrNavReload: 'Reload',
    scrNavAddress: 'Address',
    scrNavReadOnly: 'Read only',
    scrNavDismiss: 'Dismiss error',
    scrNavErr_domain_not_allowed: 'Domain is not on the allowed list',
    scrNavErr_invalid_url: 'Invalid address. Use http or https.',
    scrNavErr_tab_not_found: 'Tab not found. It was already closed.',
    scrNavErr_last_tab: 'The last tab cannot be closed',
    scrNavErr_tab_limit: 'Tab limit reached. Close one to open another.',

    desktopApprovalReview: 'Review request',
    desktopApprovalTitle: '{{name}} wants to control the desktop',
    desktopApprovalWarn:
      'It will be able to see the Mac screen, move the mouse and type. You watch live and can stop at any time. The agent never types passwords.',
    desktopDangerTitle: '{{name}} wants to do a dangerous action',
    desktopDangerNote:
      'Approval covers this action only. There is no duration to pick.',
    desktopOwnerOnly: 'Only the workspace owner decides this approval.',
    desktopApproveAction: 'Approve this action',
    scrReasonUntrusted: 'Reason written by the agent (untrusted text):',
    validityLegend: 'For how long?',
    validity_15m: '15 minutes',
    validity_1h: '1 hour',
    validity_run: 'Until the run ends',
    validityPreselected: 'Preselected',
    validityRunHint: 'Ends with the run, with or without a task',
    approvalBrowserBadge: 'Browser',
    approvalDesktopBadge: 'Desktop',

    deskBarText: '{{name}} is controlling the desktop',
    deskBarStop: 'Stop',
    deskBarStopAria: 'Stop {{name}}',
    deskBarExpiring: 'expires in ≤ 60 s',
    deskBarRemaining: '{{time}} left',
    deskBarUntilRunEnds: 'until the run ends',

    evidenceLabel_browser: 'Browser capture',
    evidenceLabel_desktop: 'Desktop capture',
    evidenceAlt_browser: 'Browser screen capture',
    evidenceAlt_desktop: 'Desktop screen capture',
    evidenceDesktopHidden:
      'Desktop capture visible only to the owner, whoever started it and the controller',
  },
};
