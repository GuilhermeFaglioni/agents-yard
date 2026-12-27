import type { TFunction } from 'i18next';
import type { PendingApprovalDTO } from '../chat/api';
import type { PaletteItem } from './CommandPalette';

/** Abas de Configurações e a chave do rótulo (mesmas de `SettingsPage`). */
const SETTINGS: [tab: string, label: string][] = [
  ['appearance', 'settingsAppearance'],
  ['account', 'settingsAccount'],
  ['workspace', 'settingsGeneral'],
  ['skills', 'settingsSkills'],
  ['models', 'settingsModels'],
  ['connectors', 'settingsConnectors'],
];

/**
 * Itens locais da paleta (GUI-26, R7): ações rápidas que já existem no produto, pedidos pendentes
 * (levam ao cartão no canal; a decisão continua lá) e páginas/abas de configurações.
 */
export function paletteCommands({
  t,
  isOwner,
  approvals,
  actions,
}: {
  t: TFunction;
  isOwner: boolean;
  approvals: PendingApprovalDTO[];
  actions: {
    newChannel: () => void;
    newDm: () => void;
    toggleTheme: () => void;
  };
}): PaletteItem[] {
  const action = (
    id: string,
    label: string,
    rest: Partial<PaletteItem>,
  ): PaletteItem => ({ id, kind: 'action', label, ...rest });
  const page = (id: string, label: string, href: string, keywords?: string) =>
    ({
      id,
      kind: 'page',
      label,
      href,
      ...(keywords ? { keywords } : {}),
    }) satisfies PaletteItem;
  return [
    ...approvals.map((a) =>
      action(`review-${a.id}`, t('paletteActionReview', { title: a.title }), {
        hint: t('paletteReviewHint', {
          agent: a.agent?.name ?? a.workflow?.name ?? '',
        }),
        href: a.workflow
          ? `/workflows/${a.workflow.id}`
          : a.channelId
            ? `/channels/${a.channelId}`
            : a.taskId
              ? `/tasks?task=${a.taskId}`
              : '/my-day',
      }),
    ),
    ...(isOwner
      ? [
          action('new-agent', t('paletteActionNewAgent'), {
            href: '/agents?tab=agents&new=agent',
          }),
          action('new-team', t('paletteActionNewTeam'), {
            href: '/agents?tab=teams&new=team',
          }),
        ]
      : []),
    action('new-task', t('paletteActionNewTask'), { href: '/tasks?new=1' }),
    action('new-channel', t('paletteActionNewChannel'), {
      run: actions.newChannel,
    }),
    action('new-dm', t('paletteActionNewDm'), { run: actions.newDm }),
    action('theme', t('paletteActionTheme'), { run: actions.toggleTheme }),
    page('tasks', t('palettePageTasks'), '/tasks'),
    page('routines', t('palettePageRoutines'), '/routines'),
    page('files', t('palettePageFiles'), '/files'),
    page('agents', t('palettePageAgents'), '/agents?tab=agents'),
    page('teams', t('palettePageTeams'), '/agents?tab=teams'),
    ...SETTINGS.map(([tab, key]) =>
      page(
        `settings-${tab}`,
        t('palettePageSettings', { tab: t(key) }),
        `/settings?tab=${tab}`,
        'settings configurações',
      ),
    ),
  ];
}
