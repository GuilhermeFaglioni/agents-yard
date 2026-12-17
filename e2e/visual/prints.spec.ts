/**
 * Prints das telas depois da integração dos PRs #1 a #18 (pedido do dono, 17/12/2026). Não compara nada:
 * só salva PNGs em `e2e/visual/__screenshots__/prints/`, que o workflow manual com `update_snapshots` sobe
 * como artefato. Nunca falha, para não esconder as outras capturas.
 */
import { type Page, test } from '@playwright/test';
import { THEME_STORAGE_KEY } from '../../apps/web/src/lib/theme';

const themes = ['light', 'dark'] as const;
const screens: { name: string; path: string; keys?: string }[] = [
  { name: 'canal', path: '/' },
  { name: 'paleta', path: '/', keys: 'Control+k' },
  { name: 'meu-dia', path: '/my-day' },
  { name: 'agentes', path: '/agents' },
  { name: 'tarefas', path: '/tasks' },
  { name: 'rotinas', path: '/routines' },
  { name: 'custos', path: '/costs' },
  { name: 'arquivos', path: '/files' },
  { name: 'configuracoes', path: '/settings' },
];

const shot = async (page: Page, name: string) => {
  const project = test.info().project.name.replace('visual-', '');
  await page.screenshot({
    path: `e2e/visual/__screenshots__/prints/${project}-${name}.png`,
    fullPage: false,
  });
};

for (const theme of themes) {
  test.describe(`prints ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });

    test(`prints: login (${theme})`, async ({ page }) => {
      try {
        await page.goto('/login');
        await page.waitForTimeout(1500);
        await shot(page, `login-${theme}`);
      } catch (error) {
        console.log(`print login ${theme}:`, error);
      }
    });

    test.describe('com sessão', () => {
      test.use({ storageState: 'e2e/.tmp/auth.json' });
      for (const s of screens)
        test(`prints: ${s.name} (${theme})`, async ({ page }) => {
          try {
            await page.goto(s.path);
            await page.waitForTimeout(2500);
            if (s.keys) {
              await page.keyboard.press(s.keys);
              await page.waitForTimeout(800);
            }
            await shot(page, `${s.name}-${theme}`);
          } catch (error) {
            console.log(`print ${s.name} ${theme}:`, error);
          }
        });
    });
  });
}
