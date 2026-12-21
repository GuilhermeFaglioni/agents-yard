/**
 * Prints temporários dos rascunhos do bot (GUI-61). Não compara nada: só salva PNGs em
 * `e2e/visual/__screenshots__/prints/`. Os rascunhos vêm de `page.route`; o resto é a pilha real.
 * Revertido no commit seguinte.
 */
import { expect, type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';
import {
  diffWorkflowDefinitions,
  workflowLeadExample,
} from '../../packages/protocol/src/workflow-diff';
import { t } from '../i18n';

const themes = ['light', 'dark'] as const;
const ISO = '2026-12-21T12:00:00.000Z';

const shot = async (page: Page, name: string) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.screenshot({
    path: `e2e/visual/__screenshots__/prints/${project}-${name}.png`,
    fullPage: false,
  });
};

async function drafts(page: Page) {
  const me = (await (await page.request.get('/api/me')).json()) as {
    orgs: { id: string }[];
  };
  const orgId = me.orgs[0]!.id;
  const agents = (await (
    await page.request.get(`/api/orgs/${orgId}/agents`)
  ).json()) as { agents?: { id: string }[] } | { id: string }[];
  const list = Array.isArray(agents) ? agents : (agents.agents ?? []);
  const agentId = list[0]?.id ?? 'agente';
  const lead = workflowLeadExample(agentId);
  const proposal = {
    ...lead,
    nodes: [
      ...lead.nodes.map((n) =>
        n.id === 'esperar' ? { ...n, seconds: 3 * 86400 } : n,
      ),
      {
        id: 'avisar',
        type: 'message' as const,
        channel: 'app' as const,
        to: 'vendas',
        text: 'Lead quente respondido: {{ input.contact }}',
      },
    ],
    edges: [...lead.edges, { from: 'responder', to: 'avisar' }],
  };
  const base = {
    proposedByAgentId: null,
    channelId: null,
    publishedVersionId: null,
    status: 'pending',
    createdAt: ISO,
    decidedAt: null,
  };
  const novo = {
    ...base,
    id: 'd-novo',
    workflowId: null,
    baseVersionId: null,
    name: 'Leads do WhatsApp',
    request:
      'Quando chegar lead no WhatsApp, classifica, se for quente me pede aprovação e responde, se não, volta em dois dias',
    definition: lead,
  };
  const mudanca = {
    ...base,
    id: 'd-mudanca',
    workflowId: 'w-leads',
    baseVersionId: 'v1',
    name: 'Leads do WhatsApp',
    request:
      'Adiciona um passo que avisa no canal #vendas e espera três dias em vez de dois',
    definition: proposal,
  };
  await page.route('**/api/orgs/*/workflow-drafts', (route) =>
    route.fulfill({ json: { drafts: [novo, mudanca] } }),
  );
  await page.route('**/api/orgs/*/workflow-drafts/d-novo', (route) =>
    route.fulfill({
      json: {
        draft: novo,
        current: null,
        diff: diffWorkflowDefinitions(null, lead),
        stale: false,
      },
    }),
  );
  await page.route('**/api/orgs/*/workflow-drafts/d-mudanca', (route) =>
    route.fulfill({
      json: {
        draft: mudanca,
        current: lead,
        diff: diffWorkflowDefinitions(lead, proposal),
        stale: false,
      },
    }),
  );
}

for (const theme of themes) {
  test.describe(`prints ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    test(`prints: rascunhos do bot (${theme})`, async ({ page }) => {
      await page.goto('/workflows');
      await drafts(page);
      await page.reload();
      await expect(
        page.getByRole('list', { name: t('wfDraftsLabel') }),
      ).toBeVisible();
      await page.waitForTimeout(600);
      await shot(page, `workflows-rascunhos-lista-${theme}`);

      await page.goto('/workflows/drafts/d-novo');
      await expect(page.getByText(t('wfDraftNotPublished'))).toBeVisible();
      await page.waitForTimeout(1200);
      await shot(page, `workflows-rascunho-novo-${theme}`);
      await page
        .getByRole('button', { name: t('wfDraftPublish') })
        .scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await shot(page, `workflows-rascunho-novo-acoes-${theme}`);

      await page.goto('/workflows/drafts/d-mudanca');
      await expect(
        page.getByRole('list', { name: t('wfDraftDiff') }),
      ).toBeVisible();
      await page.waitForTimeout(1200);
      await shot(page, `workflows-rascunho-mudanca-${theme}`);
    });
  });
}
