/**
 * Prints temporários da caixa de atendimento (GUI-62). Não compara nada: só salva PNGs em
 * `e2e/visual/__screenshots__/prints/`. A API da caixa e do WhatsApp vem de `page.route` (nenhum número
 * pareado, nada enviado); o resto da tela é a pilha real. Revertido no commit seguinte.
 */
import { expect, type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';
import { t } from '../i18n';

const themes = ['light', 'dark'] as const;
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const ahead = (min: number) => new Date(now + min * 60_000).toISOString();

const item = (
  over: Record<string, unknown>,
  inbox: Record<string, unknown>,
) => ({
  id: 'c1',
  jid: '5531988887777@s.whatsapp.net',
  title: 'Ana Souza',
  isGroup: false,
  unreadCount: 0,
  lastMessageAt: ago(14),
  lastMessagePreview: 'É para entregar até sexta.',
  ownerKind: 'none',
  ownerAgentId: null,
  agentAccess: 'none',
  isPrivate: false,
  ...over,
  inbox: {
    status: 'open',
    assignee: null,
    responseDueAt: ago(9),
    overdue: true,
    tags: ['orçamento'],
    openedAt: ago(15),
    firstResponseAt: null,
    resolvedAt: null,
    summary: null,
    noteCount: 1,
    ...inbox,
  },
});
const open = [
  item({ unreadCount: 2 }, {}),
  item(
    {
      id: 'c2',
      title: 'Marcos (obra)',
      lastMessageAt: ago(6),
      lastMessagePreview: 'Vocês abrem sábado?',
      ownerKind: 'agent',
      ownerAgentId: 'ag1',
      agentAccess: 'approval',
    },
    {
      responseDueAt: ahead(24),
      overdue: false,
      assignee: { kind: 'agent', agentId: 'ag1', name: 'Yardie' },
      tags: [],
      noteCount: 0,
    },
  ),
  item(
    {
      id: 'c3',
      title: 'Dra. Paula',
      lastMessageAt: ago(32),
      lastMessagePreview: 'Recebi a nota, obrigada!',
      ownerKind: 'me',
    },
    {
      responseDueAt: null,
      overdue: false,
      assignee: { kind: 'member', memberId: 'm-ana', name: 'Ana Lima' },
      tags: ['vip', 'clínica'],
      firstResponseAt: ago(28),
      noteCount: 0,
    },
  ),
];
const resolved = [
  item(
    {
      id: 'c9',
      title: 'Carla Mendes',
      lastMessageAt: ago(120),
      lastMessagePreview: 'Perfeito, muito obrigada!',
    },
    {
      status: 'resolved',
      responseDueAt: null,
      overdue: false,
      assignee: { kind: 'agent', agentId: 'ag1', name: 'Yardie' },
      tags: ['entrega'],
      openedAt: ago(180),
      firstResponseAt: ago(176),
      resolvedAt: ago(118),
      summary:
        'Contato pediu: Vocês entregam no sábado?\nÚltima resposta: Entregamos sim, até as 14h. Já agendei para você.\n6 mensagens · primeira resposta em 4 min · resolvida só pelo agente.',
      noteCount: 0,
    },
  ),
];
const metrics = {
  days: 7,
  firstResponseAvgMs: 12 * 60_000,
  firstResponseMedianMs: 7 * 60_000,
  responded: 18,
  resolved: 14,
  resolvedByAgent: 9,
  agentResolutionRate: 9 / 14,
  open: 3,
  waiting: 2,
  overdue: 1,
};
const messages = [
  {
    id: 'm1',
    conversationId: 'c1',
    providerMessageId: 'm1',
    fromMe: false,
    senderJid: null,
    senderName: 'Ana Souza',
    kind: 'text',
    body: 'Oi! Pode mandar o orçamento do kit de cozinha?',
    status: null,
    attention: ['quote'],
    media: null,
    transcript: null,
    transcriptStatus: null,
    sentAt: ago(15),
    editedAt: null,
    deletedAt: null,
  },
  {
    id: 'm2',
    conversationId: 'c1',
    providerMessageId: 'm2',
    fromMe: false,
    senderJid: null,
    senderName: 'Ana Souza',
    kind: 'text',
    body: 'É para entregar até sexta.',
    status: null,
    attention: ['deadline'],
    media: null,
    transcript: null,
    transcriptStatus: null,
    sentAt: ago(14),
    editedAt: null,
    deletedAt: null,
  },
];
const notes = [
  {
    id: 'n1',
    conversationId: 'c1',
    memberId: 'm-owner',
    authorName: 'Guilherme',
    body: 'Cliente antiga. Pediu desconto da última vez; posso dar 5%.',
    createdAt: ago(10),
  },
];

async function mockInbox(page: Page, isOwner: boolean) {
  await page.route('**/api/orgs/*/agents', async (route) => {
    const real = (await (await route.fetch()).json()) as {
      agents?: Record<string, unknown>[];
    };
    const first = real.agents?.[0] ?? {};
    await route.fulfill({
      json: {
        ...real,
        agents: [
          { ...first, id: 'ag1', name: 'Yardie' },
          ...(real.agents ?? []),
        ],
      },
    });
  });
  await page.route(
    /\/api\/orgs\/[^/]+\/whatsapp(\/.*)?(\?.*)?$/,
    async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname.replace(/^\/api\/orgs\/[^/]+\/whatsapp/, '');
      const method = route.request().method();
      if (path === '/inbox') {
        const filter = url.searchParams.get('filter') ?? 'open';
        const items =
          filter === 'resolved'
            ? resolved
            : filter === 'overdue'
              ? open.slice(0, 1)
              : filter === 'waiting'
                ? []
                : isOwner
                  ? open
                  : open.slice(2);
        return route.fulfill({
          json: {
            items,
            isOwner,
            memberId: isOwner ? 'm-owner' : 'm-ana',
            responseSlaMinutes: 30,
          },
        });
      }
      if (path === '/inbox/metrics') return route.fulfill({ json: metrics });
      if (path === '/inbox/members')
        return route.fulfill({
          json: {
            members: [
              { id: 'm-owner', name: 'Guilherme', role: 'owner' },
              { id: 'm-ana', name: 'Ana Lima', role: 'member' },
            ],
          },
        });
      if (/^\/inbox\/[^/]+\/notes$/.test(path))
        return route.fulfill({ json: { notes } });
      if (/^\/inbox\/[^/]+$/.test(path) && method === 'PATCH')
        return route.fulfill({ json: { item: open[0] } });
      if (/^\/conversations\/[^/]+\/messages$/.test(path))
        return route.fulfill({
          json: { conversation: open[0], contactNotes: null, messages },
        });
      if (/^\/conversations\/[^/]+\/outbox$/.test(path))
        return route.fulfill({ json: { outbox: [] } });
      return route.fulfill({ json: { ok: true } });
    },
  );
}

const shot = async (page: Page, name: string) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.waitForTimeout(600);
  await page.screenshot({
    path: `e2e/visual/__screenshots__/prints/${project}-${name}.png`,
    fullPage: false,
  });
};

for (const theme of themes) {
  test.describe(`prints ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });

    test(`prints: atendimento do dono (${theme})`, async ({ page }) => {
      await mockInbox(page, true);
      const mobile = test.info().project.name === 'visual-celular';
      await page.goto('/atendimento');
      await expect(
        page.getByRole('list', { name: t('inboxList') }),
      ).toBeVisible();
      await shot(page, `atendimento-fila-${theme}`);

      await page
        .getByRole('button', { name: /Ana Souza/ })
        .first()
        .click();
      await expect(
        page
          .getByRole('list', { name: t('whatsappHistory') })
          .getByText('É para entregar até sexta.'),
      ).toBeVisible();
      await expect(
        page.getByText('posso dar 5%', { exact: false }),
      ).toBeAttached();
      if (mobile) {
        await shot(page, `atendimento-conversa-${theme}`);
        await page.getByRole('button', { name: t('inboxShowDetails') }).click();
        await shot(page, `atendimento-detalhes-${theme}`);
      } else await shot(page, `atendimento-conversa-${theme}`);

      if (mobile)
        await page.getByRole('button', { name: t('whatsappBack') }).click();
      await page
        .getByRole('tab', { name: new RegExp(t('inboxFilter_resolved')) })
        .click();
      await page.getByRole('button', { name: /Carla Mendes/ }).click();
      if (mobile)
        await page.getByRole('button', { name: t('inboxShowDetails') }).click();
      await expect(
        page.getByRole('heading', { name: t('inboxSummary') }),
      ).toBeVisible();
      await shot(page, `atendimento-resolvida-${theme}`);
    });

    test(`prints: atendimento do membro (${theme})`, async ({ page }) => {
      await mockInbox(page, false);
      await page.goto('/atendimento');
      await expect(page.getByText(t('inboxMemberHint'))).toBeVisible();
      await page.getByRole('button', { name: /Dra. Paula/ }).click();
      await expect(
        page
          .getByRole('list', { name: t('whatsappHistory') })
          .getByText('É para entregar até sexta.'),
      ).toBeVisible();
      await shot(page, `atendimento-membro-${theme}`);
    });
  });
}
