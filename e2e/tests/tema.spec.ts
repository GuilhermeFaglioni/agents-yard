import { expect, test } from '../helpers';
import { t } from '../i18n';

test('A9: o botão Alternar tema troca o tema e a escolha em Aparência persiste ao recarregar', async ({
  signedIn: page,
}) => {
  const html = page.locator('html');
  const before = (await html.getAttribute('data-theme')) ?? 'dark';
  const other = before === 'dark' ? 'light' : 'dark';

  await page.getByRole('button', { name: t('themeToggle') }).click();
  await expect(html).toHaveAttribute('data-theme', other);
  await page.getByRole('button', { name: t('themeToggle') }).click();
  await expect(html).toHaveAttribute('data-theme', before);

  await page.getByRole('button', { name: t('settings'), exact: true }).click();
  await expect(page).toHaveURL(/\/settings/);
  await page.getByRole('tab', { name: t('settingsAppearance') }).click();
  const themes = page.getByRole('radiogroup', { name: t('settingsTheme') });
  const light = themes.getByRole('radio', { name: t('themeLight') });
  const dark = themes.getByRole('radio', { name: t('themeDark') });

  await light.click();
  await expect(light).toBeChecked();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(
    page
      .getByRole('radiogroup', { name: t('settingsTheme') })
      .getByRole('radio', { name: t('themeLight') }),
  ).toBeChecked();

  await page
    .getByRole('radiogroup', { name: t('settingsTheme') })
    .getByRole('radio', { name: t('themeDark') })
    .click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(dark).toBeChecked();
});
