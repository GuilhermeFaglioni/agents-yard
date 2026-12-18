/**
 * Prints da tela de conectores por categoria (GUI-39). Temporário: não compara nada, só salva PNGs em
 * `e2e/visual/__screenshots__/prints/`, que o workflow manual com `update_snapshots` imprime no log. Nunca falha.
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

const steps: {
  name: string;
  run: (page: Page) => Promise<void>;
  full?: boolean;
}[] = [
  { name: 'galeria', run: async () => {} },
  { name: 'galeria-inteira', run: async () => {}, full: true },
  {
    name: 'saude',
    run: async (page) => {
      await page.getByRole('button', { name: /^Saúde e academia/ }).click();
      await page.waitForTimeout(600);
    },
  },
  {
    name: 'agenda',
    run: async (page) => {
      await page
        .getByRole('button', { name: /^Agenda/ })
        .first()
        .click();
      await page.waitForTimeout(600);
    },
  },
  {
    name: 'google-oauth-app',
    run: async (page) => {
      await page
        .getByRole('button', { name: 'Adicionar Google Agenda' })
        .click();
      await page.waitForTimeout(800);
    },
  },
];

for (const theme of themes) {
  test.describe(`prints conectores ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    for (const s of steps)
      test(`prints: conectores ${s.name} (${theme})`, async ({ page }) => {
        try {
          await page.goto('/settings?tab=connectors');
          await page.waitForTimeout(2500);
          await s.run(page);
          await shot(page, `conectores-${s.name}-${theme}`, s.full);
        } catch (error) {
          console.log(`print conectores ${s.name} ${theme}:`, error);
        }
      });
  });
}
