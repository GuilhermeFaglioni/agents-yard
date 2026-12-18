/**
 * Temporário (GUI-60): prints da tela de workflows em claro/escuro, desktop/celular.
 * Salva PNGs em `e2e/visual/__screenshots__/prints/`; nunca falha.
 */
import { join } from 'node:path';
import { type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';

const themes = ['light', 'dark'] as const;

const shot = async (page: Page, name: string, fullPage = false) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.screenshot({
    path: join(
      test.info().project.testDir,
      '__screenshots__/prints',
      `${project}-${name}.png`,
    ),
    fullPage,
  });
};

/** Monta no canvas (desktop) o workflow de exemplo, publica e dispara. */
async function buildOnCanvas(page: Page) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill('Cotação de notebook');
  const canvas = page.getByRole('region', { name: 'Canvas do workflow' });
  await canvas.getByRole('button', { name: '+ Agente' }).click();
  let panel = page.getByRole('complementary', { name: 'Agente agent-1' });
  await panel.locator('select').first().selectOption({ index: 1 });
  await panel
    .getByLabel('Título da tarefa')
    .fill('Pesquisar 3 preços do notebook');
  await panel
    .getByLabel(/Critérios de aceite/)
    .fill('Lista com 3 preços e links');
  await canvas.getByRole('button', { name: '+ Condição' }).click();
  panel = page.getByRole('complementary', { name: 'Condição condition-1' });
  await panel.getByLabel(/Condição \(ex/).fill('input.urgente == true');
  await panel.getByRole('button', { name: 'Agente · Se sim' }).click();
  panel = page.getByRole('complementary', { name: 'Agente agent-2' });
  await panel.locator('select').first().selectOption({ index: 1 });
  await panel.getByLabel('Título da tarefa').fill('Resumir e recomendar');
  await panel
    .getByLabel(/Critérios de aceite/)
    .fill('Recomendação em 3 linhas');
  await page.locator('.react-flow__node[data-id="condition-1"]').click();
  await page
    .getByRole('complementary', { name: 'Condição condition-1' })
    .getByRole('button', { name: 'Esperar · Se não' })
    .click();
  await page.locator('.react-flow__node[data-id="agent-1"]').click();
  await page
    .getByRole('complementary', { name: 'Agente agent-1' })
    .getByLabel('Ligar a')
    .selectOption('condition-1');
  await canvas.getByRole('button', { name: 'Organizar' }).click();
  await shot(
    page,
    `workflows-canvas-montado-${test.info().title.includes('dark') ? 'dark' : 'light'}`,
  );
  await page.getByRole('button', { name: 'Criar e publicar' }).click();
  await page.waitForURL(/\/workflows\/(?!new)/);
  await page.getByRole('button', { name: 'Executar agora' }).click();
  await page.waitForTimeout(4000);
}

/** Monta pela tela o workflow de exemplo (Agente → Condição → sim: Agente; não: Esperar), publica e dispara. */
async function buildWorkflow(page: Page) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill('Cotação de notebook');
  await page.getByRole('button', { name: '+ Agente' }).click();
  const first = page.getByRole('listitem', { name: 'Agente agent-1' });
  await first.locator('select').first().selectOption({ index: 1 });
  await first
    .getByLabel('Título da tarefa')
    .fill('Pesquisar 3 preços do notebook');
  await first
    .getByLabel(/Critérios de aceite/)
    .fill('Lista com 3 preços e links');
  await page.getByRole('button', { name: '+ Condição' }).click();
  const cond = page.getByRole('listitem', { name: 'Condição condition-1' });
  await cond.getByLabel(/Condição \(ex/).fill('input.urgente == true');
  const yes = cond.locator('.ay-wf-branch.yes');
  await yes.getByRole('button', { name: '+ Agente' }).click();
  const second = page.getByRole('listitem', { name: 'Agente agent-2' });
  await second.locator('select').first().selectOption({ index: 1 });
  await second.getByLabel('Título da tarefa').fill('Resumir e recomendar');
  await second
    .getByLabel(/Critérios de aceite/)
    .fill('Recomendação em 3 linhas');
  await cond
    .locator('.ay-wf-branch.no')
    .getByRole('button', { name: '+ Esperar' })
    .click();
  await page.getByRole('button', { name: 'Criar e publicar' }).click();
  await page.waitForURL(/\/workflows\/(?!new)/);
  await page.getByRole('button', { name: 'Executar agora' }).click();
  await page.waitForTimeout(2500);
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
      const desktop = test.info().project.name.includes('desktop');
      try {
        if (desktop) {
          await buildOnCanvas(page);
          await shot(page, `workflows-canvas-${theme}`);
          await page.locator('.react-flow__node[data-id="agent-1"]').click();
          await page.waitForTimeout(500);
          await shot(page, `workflows-canvas-painel-${theme}`);
          await page
            .getByRole('radio', { name: 'Lista' })
            .check({ force: true });
          await page.waitForTimeout(500);
          await shot(page, `workflows-canvas-lista-${theme}`);
        } else {
          await buildWorkflow(page);
          await shot(page, `workflows-editor-${theme}`);
        }
      } catch (error) {
        console.log(`print workflows ${theme}:`, error);
      }
    });
  });
}
