import { expect, test, uid } from '../helpers';

test('A4: assistente de 4 etapas cria a tarefa e ela aparece em Em andamento', async ({
  signedIn: page,
}) => {
  const title = `Tarefa e2e ${uid()}`;
  await page.getByRole('button', { name: 'Nova tarefa' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nova tarefa' });
  await dialog.getByRole('textbox', { name: 'Título' }).fill(title);
  await dialog.getByRole('textbox', { name: 'Critério 1' }).fill('Fica pronto');
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  await expect(dialog.getByText('Etapa 4 de 4')).toBeVisible();
  await dialog.getByRole('button', { name: 'Criar tarefa' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('link', { name: 'Todas as tarefas' }).click();
  const emAndamento = page.getByRole('region', { name: 'Em andamento' });
  await expect(
    emAndamento.getByRole('button', { name: new RegExp(title) }),
  ).toBeVisible();
});
