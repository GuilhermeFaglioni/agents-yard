/**
 * Temporário (GUI-53): prints do modo ensaio, claro/escuro, desktop/celular. Salva PNGs em
 * `e2e/visual/__screenshots__/prints/`; nunca falha. Revertido no commit seguinte.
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
      `ensaio-${project}-${name}.png`,
    ),
    fullPage,
  });
};

const panel = (page: Page, name: string) =>
  page.getByRole('complementary', { name });

/** Mensagem no WhatsApp → Aprovação humana, publicado. */
async function buildFlow(page: Page, theme: string) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill(`Aviso de pedido ${theme}`);
  const canvas = page.getByRole('region', { name: 'Canvas do workflow' });
  await canvas.getByRole('button', { name: '+ Mensagem' }).click();
  let p = panel(page, 'Mensagem message-1');
  await p.locator('select').first().selectOption('whatsapp');
  await p.getByLabel(/^Para/).fill('5531988887777');
  await p
    .getByLabel(/^Texto/)
    .fill(
      'Oi {{ input.nome }}, seu pedido {{ input.pedido }} saiu para entrega!',
    );
  await p
    .getByRole('button', { name: 'Aprovação humana', exact: true })
    .click();
  p = panel(page, 'Aprovação humana approval-1');
  await p
    .getByLabel('O que precisa de aprovação')
    .fill('Abrir o PR da correção?');
  await page.getByRole('button', { name: 'Criar e publicar' }).click();
  await page.waitForURL(/\/workflows\/(?!new)/);
}

for (const theme of themes) {
  test.describe(`prints ensaio ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    test(`prints: modo ensaio (${theme})`, async ({ page }) => {
      test.setTimeout(150_000);
      page.setDefaultTimeout(20_000);
      const desktop = test.info().project.name.includes('desktop');
      const size = page.viewportSize();
      try {
        if (!desktop) await page.setViewportSize({ width: 1280, height: 800 });
        await buildFlow(page, theme);
        if (!desktop && size) await page.setViewportSize(size);
        await page.getByRole('button', { name: 'Ensaiar' }).click();
        await page
          .getByLabel('Dados de exemplo (JSON)')
          .fill('{\n  "nome": "Ana",\n  "pedido": "#4821"\n}');
        const form = page.getByRole('form', { name: 'Ensaio' });
        await form.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await shot(page, `formulario-${theme}`);
        await page.getByRole('button', { name: 'Começar ensaio' }).click();
        await page
          .getByText('Pediria aprovação: Abrir o PR da correção?')
          .waitFor({ timeout: 30000 });
        await page.waitForTimeout(800);
        await page
          .getByRole('region', { name: 'Escritas que o ensaio não fez' })
          .scrollIntoViewIfNeeded();
        await shot(page, `relatorio-${theme}`);
        if (!desktop) await shot(page, `relatorio-inteiro-${theme}`, true);
      } catch (error) {
        console.log(`print ensaio ${theme}:`, error);
        await shot(page, `erro-${theme}`, true).catch(() => {});
      }
    });
  });
}
