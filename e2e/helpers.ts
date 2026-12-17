import { test as base, expect, type Page } from '@playwright/test';

export const EMAIL = 'dev@agents.yard';
export const PASSWORD = process.env.E2E_PASSWORD ?? 'e2e-password-123';

/** Sufixo único por execução: o banco persiste entre testes (e entre reexecuções com E2E_DATABASE_URL). */
export const uid = () => Date.now().toString(36);

export async function login(page: Page, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('E-mail').fill(EMAIL);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

/** `signedIn`: página já autenticada (sessão do `auth.setup.ts`) e dentro do canal `geral`. */
export const test = base.extend<{ signedIn: Page }>({
  signedIn: async ({ page }, use) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/channels\//);
    await use(page);
  },
});
export { expect };

/** Percorre o assistente "Novo agente" (3 etapas) e confirma que o agente entrou na lista lateral. */
export async function createAgent(page: Page, name: string, handle: string) {
  await page.getByRole('button', { name: 'Novo agente' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Novo agente' });
  await dialog.getByRole('textbox', { name: 'Nome' }).fill(name);
  await dialog.getByRole('textbox', { name: 'Handle' }).fill(handle);
  await dialog
    .getByRole('textbox', { name: 'Descrição' })
    .fill('Agente criado pelo E2E');
  await dialog
    .getByRole('textbox', { name: 'Instruções' })
    .fill('Faça o que for pedido.');
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  await dialog.getByRole('button', { name: 'Criar agente' }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .getByRole('navigation', { name: 'Canais' })
      .getByRole('link', { name }),
  ).toBeVisible();
}
