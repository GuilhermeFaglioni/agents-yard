import { test as base, expect, type Page } from '@playwright/test';
import { t } from './i18n';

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

/** Os testes que precisam do runner (agente responde, arquivos) são pulados com `E2E_RUNNER=0`. */
export const runnerOff = process.env.E2E_RUNNER === '0';
export const RUNNER_OFF_REASON =
  'precisa do runner com o CLI falso (desligado por E2E_RUNNER=0)';

/** Tempo para a primeira resposta do agente: inclui o runner conectar e o worker pegar a run. */
export const AGENT_TIMEOUT = 90_000;

/** Texto exato dentro de um nome acessível (escapa caracteres de regex). */
export const containing = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

export const channelLog = (page: Page) =>
  page.getByRole('log', { name: t('messagesLive') });

/** Escreve no canal aberto e envia (a menção `@yardie` vai no texto). */
export async function sendMessage(page: Page, text: string) {
  await page.getByRole('combobox', { name: t('composerLabel') }).fill(text);
  await page.getByRole('button', { name: t('send') }).click();
  await expect(
    channelLog(page).getByRole('article').filter({ hasText: text }),
  ).toBeVisible();
}
