import { expect, login, test } from '../helpers';

test('sessão: entra uma vez e salva o estado de autenticação', async ({
  page,
}) => {
  await login(page);
  await expect(page).toHaveURL(/\/channels\//);
  await page.context().storageState({ path: 'e2e/.tmp/auth.json' });
});
