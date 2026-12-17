/**
 * Regressão visual (spec docs/specs/passo-12/17-e2e-ci.md, A15). Só roda nos projetos `visual-desktop` e
 * `visual-celular` (E2E_VISUAL=1). Referências em `e2e/visual/__screenshots__/`, geradas no CI (Linux) pelo
 * workflow manual com `update_snapshots`, depois que o redesign (GUI-35) estabilizar.
 * O que muda de execução para execução (lista de canais e agentes, mensagens) fica mascarado.
 */
import { expect, type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';
import { channelLog } from '../helpers';
import { t } from '../i18n';

const themes = ['light', 'dark'] as const;
const dynamic = (page: Page) => [
  page.getByRole('navigation', { name: t('channelsNav') }),
  channelLog(page),
];

for (const theme of themes) {
  test.describe(`tema ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });

    test(`A15: login (${theme})`, async ({ page }) => {
      await page.goto('/login');
      await expect(
        page.getByRole('button', { name: t('submit') }),
      ).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page).toHaveScreenshot(`login-${theme}.png`, {
        fullPage: true,
      });
    });

    test.describe('com sessão', () => {
      test.use({ storageState: 'e2e/.tmp/auth.json' });

      test(`A15: canal geral (${theme})`, async ({ page }) => {
        await page.goto('/');
        await expect(page).toHaveURL(/\/channels\//);
        await expect(
          page.getByRole('heading', { name: 'geral', level: 2 }),
        ).toBeVisible();
        await expect(page).toHaveScreenshot(`canal-${theme}.png`, {
          mask: dynamic(page),
        });
      });

      test(`A15: Configurações → Aparência (${theme})`, async ({ page }) => {
        await page.goto('/settings');
        await page.getByRole('tab', { name: t('settingsAppearance') }).click();
        await expect(
          page.getByRole('radiogroup', { name: t('settingsTheme') }),
        ).toBeVisible();
        await expect(page).toHaveScreenshot(`aparencia-${theme}.png`, {
          mask: dynamic(page),
        });
      });
    });
  });
}
