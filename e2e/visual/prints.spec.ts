/**
 * Temporário (GUI-51): prints da tela de workflows em claro/escuro, desktop/celular.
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

/** Monta pela tela o workflow de exemplo (Agente → Condição → sim: Agente; não: Esperar), publica e dispara. */
async function buildWorkflow(page: Page) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill('Cotação de notebook');
  await page.getByRole('button', { name: '+ Agente' }).click();
  const first = page.getByRole('listitem', { name: 'Agente agent-1' });
  await first.getByLabel('Agente', { exact: true }).selectOption({ index: 1 });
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
  await second.getByLabel('Agente', { exact: true }).selectOption({ index: 1 });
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
      try {
        await buildWorkflow(page);
        const editor = page.url();
        await shot(page, `workflows-editor-${theme}`);
        await shot(page, `workflows-editor-inteiro-${theme}`, true);
        await page.goto('/workflows');
        await page.waitForTimeout(2000);
        await shot(page, `workflows-lista-${theme}`);
        await page.goto(editor);
        await page.waitForTimeout(2000);
        await page
          .getByRole('list', { name: 'Passos da execução' })
          .scrollIntoViewIfNeeded();
        await shot(page, `workflows-linha-do-tempo-${theme}`);
      } catch (error) {
        console.log(`print workflows ${theme}:`, error);
      }
    });
  });
}
