/**
 * Textos da PWA completa (spec passo-12/16): notificações push (usados também pelo service worker,
 * com `{{agent}}`/`{{title}}`), faixa offline e Configurações → Notificações.
 */
export const passo12pwa = {
  'pt-BR': {
    pushApprovalTitle: 'Aprovação pendente',
    pushApprovalBody: '{{agent}} pede sua aprovação: {{title}}',
    pushApprovalBodyTitle: 'Pedido de aprovação: {{title}}',
    pushApprovalBodyPlain: 'Um agente pede sua aprovação.',
    pushBlockedTitle: 'Impedimento',
    pushBlockedBody: '{{agent}} precisa de você: {{title}}',
    pushBlockedBodyTitle: 'Travou e precisa de você: {{title}}',
    pushBlockedBodyPlain: 'Um trabalho travou e precisa de você.',
    pushDoneTitle: 'Entrega concluída',
    pushDoneBody: '{{agent}} entregou: {{title}}',
    pushDoneBodyTitle: 'Entregue: {{title}}',
    pushDoneBodyPlain: 'Uma tarefa foi entregue.',
    pushWhatsappTitle: 'WhatsApp',
    pushWhatsappBody: '{{agent}}: {{title}}',
    pushWhatsappBodyTitle: '{{title}}',
    pushWhatsappBodyPlain: 'Uma mensagem no WhatsApp precisa de você.',
    pushPrefWhatsapp: 'WhatsApp',
    pushPrefWhatsappHint:
      'Pergunta, reclamação, prazo ou pedido de orçamento de um contato.',
    pushTestTitle: 'Notificações ligadas',
    pushTestBody: 'Este dispositivo vai receber os avisos do Agents Yard.',
    pushGenericTitle: 'Agents Yard',
    pushGenericBody: 'Há novidades para você.',
    offlineDataBar: 'Sem conexão: mostrando os dados salvos neste dispositivo.',
    settingsNotifications: 'Notificações',
    settingsNotificationsIntro:
      'Avisos no celular ou no computador quando algo precisa de você. Cada dispositivo tem as próprias escolhas.',
    pushDevice: 'Receber neste dispositivo',
    pushDeviceHint:
      'O navegador pede permissão na primeira vez. Os avisos chegam mesmo com o app fechado.',
    pushTypes: 'O que avisar',
    pushPrefApproval: 'Pedidos de aprovação',
    pushPrefApprovalHint: 'Um agente quer fazer algo que precisa do seu sim.',
    pushPrefBlocked: 'Impedimentos',
    pushPrefBlockedHint: 'Um agente travou ou fez uma pergunta para você.',
    pushPrefDone: 'Entregas concluídas',
    pushPrefDoneHint: 'Uma tarefa que você pediu foi entregue.',
    pushPrefPreview: 'Mostrar detalhes',
    pushPrefPreviewHint:
      'Nome do agente e título da tarefa no aviso. Desligado, o aviso diz só o tipo (bom para tela bloqueada).',
    pushTest: 'Enviar teste',
    pushTestSent: 'Teste enviado. Deve chegar em alguns segundos.',
    pushTestFailed: 'Não foi possível enviar o teste.',
    pushSaveFailed: 'Não foi possível salvar a escolha.',
    pushEnableFailed:
      'Não foi possível ligar as notificações neste dispositivo.',
    pushUnsupported: 'Este navegador não recebe notificações push.',
    pushUnsupportedIos:
      'No iPhone e no iPad, as notificações só funcionam com o app instalado: toque em Compartilhar e depois em “Adicionar à Tela de Início”, e abra pelo ícone.',
    pushServerOff:
      'As notificações push não estão configuradas neste servidor.',
    pushServerOffHint:
      'Quem administra o servidor precisa definir VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT (gere com bun run push:vapid).',
    pushDenied:
      'As notificações estão bloqueadas para este site. Libere nas configurações do navegador e volte aqui.',
    pushLoadFailed: 'Não foi possível carregar as notificações.',
    pwaInstall: 'Instalar o app',
    pwaInstallHint:
      'Abre em janela própria, com ícone na Tela de Início, e funciona sem conexão com os dados recentes.',
    pwaInstallButton: 'Instalar',
  },
  'en-US': {
    pushApprovalTitle: 'Approval needed',
    pushApprovalBody: '{{agent}} asks for your approval: {{title}}',
    pushApprovalBodyTitle: 'Approval request: {{title}}',
    pushApprovalBodyPlain: 'An agent asks for your approval.',
    pushBlockedTitle: 'Blocker',
    pushBlockedBody: '{{agent}} needs you: {{title}}',
    pushBlockedBodyTitle: 'Stuck and needs you: {{title}}',
    pushBlockedBodyPlain: 'Some work is stuck and needs you.',
    pushDoneTitle: 'Delivered',
    pushDoneBody: '{{agent}} delivered: {{title}}',
    pushDoneBodyTitle: 'Delivered: {{title}}',
    pushDoneBodyPlain: 'A task was delivered.',
    pushWhatsappTitle: 'WhatsApp',
    pushWhatsappBody: '{{agent}}: {{title}}',
    pushWhatsappBodyTitle: '{{title}}',
    pushWhatsappBodyPlain: 'A WhatsApp message needs you.',
    pushPrefWhatsapp: 'WhatsApp',
    pushPrefWhatsappHint:
      'A question, complaint, deadline or quote request from a contact.',
    pushTestTitle: 'Notifications on',
    pushTestBody: 'This device will receive Agents Yard alerts.',
    pushGenericTitle: 'Agents Yard',
    pushGenericBody: 'There is something new for you.',
    offlineDataBar: 'No connection: showing the data saved on this device.',
    settingsNotifications: 'Notifications',
    settingsNotificationsIntro:
      'Alerts on your phone or computer when something needs you. Each device keeps its own choices.',
    pushDevice: 'Receive on this device',
    pushDeviceHint:
      'The browser asks for permission the first time. Alerts arrive even with the app closed.',
    pushTypes: 'What to alert',
    pushPrefApproval: 'Approval requests',
    pushPrefApprovalHint: 'An agent wants to do something that needs your yes.',
    pushPrefBlocked: 'Blockers',
    pushPrefBlockedHint: 'An agent got stuck or asked you a question.',
    pushPrefDone: 'Deliveries',
    pushPrefDoneHint: 'A task you asked for was delivered.',
    pushPrefPreview: 'Show details',
    pushPrefPreviewHint:
      'Agent name and task title in the alert. When off, the alert only says the type (good for the lock screen).',
    pushTest: 'Send test',
    pushTestSent: 'Test sent. It should arrive in a few seconds.',
    pushTestFailed: 'Could not send the test.',
    pushSaveFailed: 'Could not save the choice.',
    pushEnableFailed: 'Could not turn on notifications on this device.',
    pushUnsupported: 'This browser does not receive push notifications.',
    pushUnsupportedIos:
      'On iPhone and iPad, notifications only work with the app installed: tap Share, then “Add to Home Screen”, and open it from the icon.',
    pushServerOff: 'Push notifications are not configured on this server.',
    pushServerOffHint:
      'Whoever runs the server needs to set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (generate them with bun run push:vapid).',
    pushDenied:
      'Notifications are blocked for this site. Allow them in the browser settings and come back here.',
    pushLoadFailed: 'Could not load notifications.',
    pwaInstall: 'Install the app',
    pwaInstallHint:
      'Opens in its own window, with an icon on the Home Screen, and works offline with recent data.',
    pwaInstallButton: 'Install',
  },
};
