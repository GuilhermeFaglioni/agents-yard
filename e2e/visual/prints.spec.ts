/**
 * Temporário (GUI-51): prints da tela de workflows em claro/escuro, desktop/celular.
 * Salva PNGs em `e2e/visual/__screenshots__/prints/`; nunca falha.
 */
import { type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';

const themes = ['light', 'dark'] as const;

const shot = async (page: Page, name: string, fullPage = false) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.screenshot({
    path: `e2e/visual/__screenshots__/prints/${project}-${name}.png`,
    fullPage,
  });
};

async function seedWorkflow(page: Page) {
  const me = await (await page.request.get('/api/me')).json();
  const orgId = me.orgs[0].id as string;
  const agentsJson = await (
    await page.request.get(`/api/orgs/${orgId}/agents`)
  ).json();
  const agents = (agentsJson.agents ?? agentsJson) as { id: string }[];
  const agentId = agents[0]?.id ?? '';
  const definition = {
    version: 1,
    trigger: { kind: 'manual' },
    start: 'agent-1',
    nodes: [
      {
        id: 'agent-1',
        type: 'agent',
        agentId,
        title: 'Pesquisar 3 preços do notebook',
        criteria: ['Lista com 3 preços e links'],
      },
      {
        id: 'condition-1',
        type: 'condition',
        expression: 'input.urgente == true',
      },
      {
        id: 'agent-2',
        type: 'agent',
        agentId,
        title: 'Resumir e recomendar',
        criteria: ['Recomendação em 3 linhas'],
      },
      { id: 'wait-1', type: 'wait', mode: 'duration', seconds: 86400 },
    ],
    edges: [
      { from: 'agent-1', to: 'condition-1' },
      { from: 'condition-1', to: 'agent-2', branch: 'true' },
      { from: 'condition-1', to: 'wait-1', branch: 'false' },
    ],
  };
  const created = await (
    await page.request.post(`/api/orgs/${orgId}/workflows`, {
      data: { name: 'Cotação de notebook', definition },
    })
  ).json();
  const id = created.workflow.id as string;
  await page.request.post(`/api/orgs/${orgId}/workflows/${id}/runs`, {
    data: { input: { urgente: true } },
  });
  return id;
}

for (const theme of themes) {
  test.describe(`prints workflows ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    test(`prints: workflows (${theme})`, async ({ page }) => {
      try {
        const id = await seedWorkflow(page);
        await page.goto('/workflows');
        await page.waitForTimeout(2000);
        await shot(page, `workflows-lista-${theme}`);
        await page.goto(`/workflows/${id}`);
        await page.waitForTimeout(3000);
        await shot(page, `workflows-editor-${theme}`);
        await shot(page, `workflows-editor-inteiro-${theme}`, true);
        await page.goto('/workflows/new');
        await page.waitForTimeout(1500);
        await page.getByRole('button', { name: '+ Agente' }).click();
        await page.getByRole('button', { name: '+ Condição' }).click();
        await page.waitForTimeout(500);
        await shot(page, `workflows-novo-${theme}`);
      } catch (error) {
        console.log(`print workflows ${theme}:`, error);
      }
    });
  });
}
