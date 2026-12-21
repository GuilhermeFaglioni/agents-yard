/**
 * Prints temporários da tela de WhatsApp (GUI-54, GUI-55, GUI-56). Não compara nada: só salva PNGs em
 * `e2e/visual/__screenshots__/prints/`. A API do WhatsApp vem de `page.route` (nenhum número pareado,
 * nada enviado); o resto da tela é a pilha real. Revertido no commit seguinte.
 */
import { expect, type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';
import { t } from '../i18n';

const themes = ['light', 'dark'] as const;
const now = Date.now();
const ago = (min: number) => new Date(now - min * 60_000).toISOString();
const ana = '5531988887777@s.whatsapp.net';

const conversation = (over: Record<string, unknown>) => ({
  id: 'c1',
  jid: ana,
  title: 'Ana Souza',
  isGroup: false,
  unreadCount: 0,
  lastMessageAt: ago(3),
  lastMessagePreview: 'Áudio',
  ownerKind: 'agent',
  ownerAgentId: 'ag1',
  agentAccess: 'approval',
  isPrivate: false,
  ...over,
});
const conversations = [
  conversation({ unreadCount: 2 }),
  conversation({
    id: 'c2',
    jid: '5531977776666@s.whatsapp.net',
    title: 'Marcos (obra)',
    lastMessageAt: ago(42),
    lastMessagePreview: 'Mandei o orçamento atualizado',
    ownerKind: 'me',
    ownerAgentId: null,
    agentAccess: 'none',
  }),
  conversation({
    id: 'c3',
    jid: '120363000000@g.us',
    title: 'Família',
    isGroup: true,
    unreadCount: 5,
    lastMessageAt: ago(90),
    lastMessagePreview: 'Domingo almoço aqui em casa?',
    ownerKind: 'none',
    ownerAgentId: null,
    agentAccess: 'none',
  }),
  conversation({
    id: 'c4',
    jid: '5531966665555@s.whatsapp.net',
    title: 'Dra. Paula',
    lastMessageAt: ago(300),
    lastMessagePreview: 'Confirmado para quinta às 15h',
    ownerKind: 'me',
    ownerAgentId: null,
    agentAccess: 'none',
    isPrivate: true,
  }),
];
const message = (id: string, over: Record<string, unknown>) => ({
  id,
  conversationId: 'c1',
  providerMessageId: id,
  fromMe: false,
  senderJid: ana,
  senderName: 'Ana',
  kind: 'text',
  body: '',
  status: null,
  attention: [],
  media: null,
  transcript: null,
  transcriptStatus: null,
  sentAt: ago(30),
  editedAt: null,
  deletedAt: null,
  ...over,
});
const messages = [
  message('m1', {
    body: 'Oi! Tudo bem? Te mando as fotos da cozinha',
    sentAt: ago(30),
  }),
  message('m2', {
    kind: 'image',
    body: 'Ficou assim depois da pintura',
    media: {
      status: 'stored',
      mime: 'image/svg+xml',
      fileName: null,
      size: 182_000,
    },
    sentAt: ago(29),
  }),
  message('m3', {
    fromMe: true,
    senderJid: null,
    senderName: null,
    body: 'Ficou lindo! Quanto deu no total?',
    status: 'read',
    sentAt: ago(20),
  }),
  message('m4', {
    kind: 'document',
    body: 'orcamento-cozinha.pdf',
    media: {
      status: 'stored',
      mime: 'application/pdf',
      fileName: 'orcamento-cozinha.pdf',
      size: 248_320,
    },
    sentAt: ago(6),
  }),
  message('m5', {
    kind: 'audio',
    media: {
      status: 'stored',
      mime: 'audio/wav',
      fileName: null,
      size: 64_000,
    },
    transcript:
      'Deu doze mil no total, com a bancada. O pedreiro chega terça às oito pra terminar o rodapé. Você consegue me mandar o sinal até sexta?',
    transcriptStatus: 'done',
    attention: ['question', 'deadline'],
    sentAt: ago(3),
  }),
];
const outbox = [
  {
    id: 'o1',
    conversationId: 'c1',
    kind: 'text',
    body: 'Combinado, Ana! Mando o sinal na quinta.',
    media: null,
    status: 'pending_approval',
    origin: 'agent',
    agentId: 'ag1',
    approvalId: 'ap1',
    scheduledAt: ago(1),
    sentAt: null,
    errorCode: null,
  },
];
const results = [
  {
    messageId: 'm5',
    conversationId: 'c1',
    conversationTitle: 'Ana Souza',
    fromMe: false,
    senderName: 'Ana',
    kind: 'audio',
    snippet: 'O pedreiro chega terça às oito pra terminar o rodapé.',
    fromTranscript: true,
    sentAt: ago(3),
    score: 0.41,
    match: 'semantic',
  },
  {
    messageId: 'x2',
    conversationId: 'c2',
    conversationTitle: 'Marcos (obra)',
    fromMe: false,
    senderName: 'Marcos',
    kind: 'text',
    snippet: 'O pedreiro pediu pra deixar a chave com o porteiro.',
    fromTranscript: false,
    sentAt: ago(1500),
    score: null,
    match: 'text',
  },
];
const digest = {
  date: new Date(now).toISOString().slice(0, 10),
  timeZone: 'America/Sao_Paulo',
  digestHour: 0,
  ready: true,
  totals: { conversations: 3, received: 14, sent: 6, needsYou: 2 },
  conversations: [
    {
      id: 'c1',
      title: 'Ana Souza',
      isGroup: false,
      received: 5,
      sent: 1,
      unanswered: true,
      lastAt: ago(3),
      attention: [
        {
          messageId: 'm5',
          reasons: ['question', 'deadline'],
          preview: 'Você consegue me mandar o sinal até sexta?',
          at: ago(3),
        },
      ],
    },
    {
      id: 'c2',
      title: 'Marcos (obra)',
      isGroup: false,
      received: 4,
      sent: 3,
      unanswered: false,
      lastAt: ago(42),
      attention: [
        {
          messageId: 'x3',
          reasons: ['quote'],
          preview: 'Mandei o orçamento atualizado',
          at: ago(42),
        },
      ],
    },
  ],
};
const photo = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
<defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4efe6"/><stop offset="1" stop-color="#e6dccb"/></linearGradient>
<linearGradient id="c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b8f7b"/><stop offset="1" stop-color="#3f6f5d"/></linearGradient></defs>
<rect width="640" height="420" fill="url(#w)"/><rect x="0" y="300" width="640" height="120" fill="#cdbfa8"/>
<rect x="60" y="210" width="520" height="100" rx="6" fill="url(#c)"/><rect x="50" y="196" width="540" height="18" rx="4" fill="#f8f6f2"/>
<rect x="90" y="230" width="140" height="64" rx="4" fill="#4e8270"/><rect x="250" y="230" width="140" height="64" rx="4" fill="#4e8270"/><rect x="410" y="230" width="140" height="64" rx="4" fill="#4e8270"/>
<rect x="80" y="60" width="200" height="90" rx="6" fill="url(#c)"/><rect x="360" y="60" width="200" height="90" rx="6" fill="url(#c)"/>
<circle cx="320" cy="40" r="14" fill="#f2c14e"/><rect x="318" y="0" width="4" height="26" fill="#8a8172"/>
<rect x="290" y="150" width="60" height="46" rx="4" fill="#b9d7cc"/><path d="M300 150 q20 -40 40 0" fill="#7fb59f"/></svg>`;
// WAV mudo de 2 s (8 kHz, 8 bits) para o player do áudio ter duração.
const silence = (() => {
  const samples = 16_000;
  const buf = Buffer.alloc(44 + samples, 128);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples, 40);
  return buf;
})();

async function mockWhatsapp(page: Page) {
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
      if (path === '')
        return route.fulfill({
          json: {
            state: 'connected',
            phoneJid: '5531999990000@s.whatsapp.net',
            profileName: 'Guilherme',
          },
        });
      if (path === '/conversations')
        return route.fulfill({ json: { conversations } });
      if (/^\/conversations\/[^/]+\/messages$/.test(path)) {
        if (route.request().method() !== 'GET')
          return route.fulfill({ status: 201, json: { outbox: outbox[0] } });
        return route.fulfill({
          json: {
            conversation: conversations[0],
            contactNotes: 'Vizinha do 302; reforma da cozinha.',
            messages,
          },
        });
      }
      if (/^\/conversations\/[^/]+\/outbox$/.test(path))
        return route.fulfill({ json: { outbox } });
      if (/^\/conversations\/[^/]+\/read$/.test(path))
        return route.fulfill({ json: { ok: true } });
      if (path === '/digest') return route.fulfill({ json: digest });
      if (path === '/search') return route.fulfill({ json: { results } });
      if (path === '/messages/m2/media')
        return route.fulfill({ body: photo, contentType: 'image/svg+xml' });
      if (/^\/messages\/[^/]+\/media$/.test(path))
        return route.fulfill({ body: silence, contentType: 'audio/wav' });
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
      await mockWhatsapp(page);
    });

    test(`prints: whatsapp (${theme})`, async ({ page }) => {
      const mobile = test.info().project.name === 'visual-celular';
      await page.goto('/whatsapp');
      await expect(
        page.getByRole('list', { name: t('whatsappConversations') }),
      ).toBeVisible();
      if (mobile) await shot(page, `whatsapp-lista-${theme}`);

      await page
        .getByRole('button', { name: /Ana Souza/ })
        .first()
        .click();
      await expect(
        page.getByText('Deu doze mil no total', { exact: false }),
      ).toBeVisible();
      await page
        .getByText('Deu doze mil no total', { exact: false })
        .scrollIntoViewIfNeeded();
      await shot(page, `whatsapp-conversa-${theme}`);

      if (mobile) {
        await page
          .getByRole('img', { name: 'Ficou assim depois da pintura' })
          .scrollIntoViewIfNeeded();
        await shot(page, `whatsapp-midia-${theme}`);
      }

      await page.locator('[data-testid="wa-file"]').setInputFiles({
        name: 'foto-rodape.jpg',
        mimeType: 'image/jpeg',
        buffer: Buffer.alloc(240_000, 1),
      });
      await page
        .getByRole('textbox', { name: t('whatsappMessage') })
        .fill('Olha como ficou o rodapé');
      await shot(page, `whatsapp-anexo-${theme}`);

      if (mobile)
        await page.getByRole('button', { name: t('whatsappBack') }).click();
      await page
        .getByRole('searchbox', { name: t('whatsappSearch') })
        .fill('pedreiro');
      await expect(
        page.getByRole('list', { name: t('whatsappSearchResults') }),
      ).toBeVisible();
      await shot(page, `whatsapp-busca-${theme}`);

      await page.goto('/my-day');
      const card = page
        .getByText(t('whatsappDigestTitle'), { exact: false })
        .first();
      if (
        await card.waitFor({ timeout: 10_000 }).then(
          () => true,
          () => false,
        )
      ) {
        await card.scrollIntoViewIfNeeded();
        await shot(page, `whatsapp-meu-dia-${theme}`);
      }
    });
  });
}
