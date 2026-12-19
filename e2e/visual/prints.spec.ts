/**
 * Temporário (GUI-68): prints dos nós Decidir com IA, Ferramenta, Aprovação humana e Mensagem, em claro/escuro,
 * desktop/celular. Salva PNGs em `e2e/visual/__screenshots__/prints/`; nunca falha. Revertido no commit seguinte.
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
      `gui68-${project}-${name}.png`,
    ),
    fullPage,
  });
};

const panel = (page: Page, name: string) =>
  page.getByRole('complementary', { name });

/** Monta no canvas Decidir com IA → Ferramenta → Aprovação humana → Mensagem. */
async function buildFlow(page: Page, theme: string) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill('Atendimento com aprovação');
  const canvas = page.getByRole('region', { name: 'Canvas do workflow' });
  await canvas.getByRole('button', { name: '+ Decidir com IA' }).click();
  let p = panel(page, 'Decidir com IA decide-1');
  await p.locator('select').first().selectOption({ index: 1 });
  await p
    .getByLabel('Pergunta para o agente decidir')
    .fill('O pedido do cliente é urgente?');
  await p
    .getByLabel(/Saídas \(uma por linha/)
    .fill('Responder hoje\nResponder na semana');
  await p.getByRole('button', { name: 'Ferramenta · Responder hoje' }).click();
  p = panel(page, 'Ferramenta tool-1');
  await p.locator('select').first().selectOption({ index: 1 });
  await p.getByLabel(/Ferramenta ou conector/).fill('github');
  await p
    .getByLabel(/O que fazer com a ferramenta/)
    .fill('Abra uma issue com o pedido');
  await p
    .getByRole('button', { name: 'Aprovação humana', exact: true })
    .click();
  p = panel(page, 'Aprovação humana approval-1');
  await p.getByLabel('O que precisa de aprovação').fill('Enviar a resposta?');
  await p.getByLabel(/^Detalhe/).fill('Cliente {{ input.nome }}');
  await p.getByRole('button', { name: 'Mensagem · Aprovado' }).click();
  p = panel(page, 'Mensagem message-1');
  await p.getByLabel(/^Para/).fill('geral');
  await p.getByLabel(/^Texto/).fill('Resposta aprovada para {{ input.nome }}');
  await page.locator('.react-flow__node[data-id="decide-1"]').click();
  await panel(page, 'Decidir com IA decide-1')
    .getByRole('button', { name: 'Esperar · Responder na semana' })
    .click();
  await canvas.getByRole('button', { name: 'Organizar' }).click();
  await page.waitForTimeout(600);
  await shot(page, `canvas-${theme}`);
  await page.locator('.react-flow__node[data-id="decide-1"]').click();
  await page.waitForTimeout(400);
  await shot(page, `painel-decidir-${theme}`);
  await page.locator('.react-flow__node[data-id="approval-1"]').click();
  await page.waitForTimeout(400);
  await shot(page, `painel-aprovacao-${theme}`);
}

/** Aprovação humana sozinha: publica, executa e mostra o pedido na linha do tempo. */
async function approvalRun(page: Page) {
  await page.goto('/workflows/new');
  await page.getByLabel('Nome').fill('Aprovar proposta');
  const canvas = page.getByRole('region', { name: 'Canvas do workflow' });
  await canvas.getByRole('button', { name: '+ Aprovação humana' }).click();
  const p = panel(page, 'Aprovação humana approval-1');
  await p
    .getByLabel('O que precisa de aprovação')
    .fill('Enviar a proposta para a Ana?');
  await p.getByLabel(/^Detalhe/).fill('Valor de R$ 4.800, entrega em 10 dias');
  await page.getByRole('button', { name: 'Criar e publicar' }).click();
  await page.waitForURL(/\/workflows\/(?!new)/);
  await page.getByRole('button', { name: 'Executar agora' }).click();
  await page
    .getByRole('button', { name: 'Aprovar' })
    .waitFor({ timeout: 15000 });
}

for (const theme of themes) {
  test.describe(`prints gui68 ${theme}`, () => {
    test.use({ storageState: 'e2e/.tmp/auth.json' });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        ([key, value]) => localStorage.setItem(key, value),
        [THEME_STORAGE_KEY, theme] as const,
      );
    });
    test(`prints: nós da GUI-68 (${theme})`, async ({ page }) => {
      const desktop = test.info().project.name.includes('desktop');
      const size = page.viewportSize();
      try {
        if (desktop) await buildFlow(page, theme);
        // O canvas só existe no desktop: no celular monta largo e volta ao tamanho do aparelho.
        if (!desktop) await page.setViewportSize({ width: 1280, height: 800 });
        await approvalRun(page);
        if (!desktop && size) await page.setViewportSize(size);
        await page.waitForTimeout(800);
        await page
          .getByRole('list', { name: 'Passos da execução' })
          .scrollIntoViewIfNeeded();
        await shot(page, `aprovacao-linha-do-tempo-${theme}`);
        if (!desktop) await shot(page, `aprovacao-inteira-${theme}`, true);
      } catch (error) {
        console.log(`print gui68 ${theme}:`, error);
      }
    });
  });
}
