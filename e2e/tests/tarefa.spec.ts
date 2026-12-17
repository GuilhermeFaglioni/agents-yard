import { expect, test, uid } from '../helpers';
import { t } from '../i18n';

test('A4: assistente de 4 etapas cria a tarefa e ela aparece em Em andamento', async ({
  signedIn: page,
}) => {
  const title = `Tarefa e2e ${uid()}`;
  await page.getByRole('button', { name: 'Nova tarefa' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Nova tarefa' });
  await dialog.getByRole('textbox', { name: 'Título' }).fill(title);
  await dialog.getByRole('textbox', { name: 'Critério 1' }).fill('Fica pronto');
  await dialog.getByRole('button', { name: /Próximo/ }).click();
  // Atribui a si mesmo: com o runner falso ligado, uma tarefa de agente seria executada e sairia de
  // "Em andamento" antes da verificação. A tarefa de pessoa fica parada na coluna, como o A4 pede.
  const responsavel = dialog.getByRole('combobox', { name: t('taskAssignTo') });
  const eu = await responsavel
    .locator('option', { hasText: t('assigneeMe', { name: '' }).trim() })
    .getAttribute('value');
  await responsavel.selectOption(eu ?? '');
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
