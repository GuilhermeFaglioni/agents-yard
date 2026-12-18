/** Prints temporários da aba Servidor MCP (GUI-46). Só salva PNGs; revertido no commit seguinte. */
import { expect, type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';
import { t } from '../i18n';

const shot = async (page: Page, name: string) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.screenshot({
    path: `e2e/visual/__screenshots__/prints/${project}-${name}.png`,
    fullPage: false,
  });
};

for (const theme of ['light', 'dark'] as const) {
  test.describe(`prints mcp ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    test(`prints: servidor mcp (${theme})`, async ({ page }) => {
      await page.goto('/settings?tab=mcp');
      const name = page.getByLabel(t('mcpTokenName'));
      await expect(name).toBeVisible();
      await page.waitForTimeout(600);
      await shot(page, `mcp-vazio-${theme}`);
      await name.fill(`Claude Code ${theme}`);
      await page
        .getByRole('checkbox', { name: t('mcpScope_approvals:decide') })
        .check();
      await page.getByRole('button', { name: t('mcpCreate') }).click();
      await expect(page.getByText(t('mcpTokenOnce'))).toBeVisible();
      await page.waitForTimeout(600);
      await shot(page, `mcp-token-criado-${theme}`);
      await page.getByRole('button', { name: t('mcpDismiss') }).click();
      await page
        .getByText(`Claude Code ${theme}`)
        .first()
        .scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await shot(page, `mcp-lista-${theme}`);
    });
  });
}
