import { EMAIL, expect, login, test } from '../helpers';

test('A1: entrar com o e-mail e a senha do seed abre o canal geral', async ({
  page,
}) => {
  await login(page);
  await expect(page).toHaveURL(/\/channels\//);
  await expect(
    page.getByRole('heading', { name: 'geral', level: 2 }),
  ).toBeVisible();
});

test('A1: senha errada mostra erro e permanece no login', async ({ page }) => {
  await login(page, 'senha-errada-123');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.getByLabel('E-mail')).toHaveValue(EMAIL);
});
