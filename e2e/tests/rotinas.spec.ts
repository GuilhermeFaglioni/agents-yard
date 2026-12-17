import { containing, expect, test, uid } from '../helpers';
import { t } from '../i18n';

test('A10: o assistente cria uma rotina diária, que aparece na lista e pode ser pausada e retomada', async ({
  signedIn: page,
}) => {
  const name = `Resumo e2e ${uid()}`;
  await page.getByRole('link', { name: t('routinesNavAll') }).click();
  await expect(page).toHaveURL(/\/routines/);
  // Lista vazia mostra "Criar primeira rotina"; com rotinas, "Nova rotina" no cabeçalho.
  await page
    .getByRole('button', {
      name: new RegExp(`${t('routineNew')}|${t('routineCreateFirst')}`),
    })
    .first()
    .click();

  const dialog = page.getByRole('dialog', { name: t('routineNewTitle') });
  await dialog.getByLabel(t('routineName')).fill(name);
  await dialog.getByLabel(t('routineTime')).fill('07:30');
  const next = dialog.getByRole('button', { name: t('routineWizNext') });
  await next.click();
  await next.click();
  await dialog.getByLabel(t('routineTaskTitle')).fill('Resumir o dia');
  await dialog
    .getByLabel(containing(t('routineCriteria')))
    .fill('Resumo postado no canal');
  await next.click();
  await expect(dialog.getByText(name)).toBeVisible();
  await dialog.getByRole('button', { name: t('routineCreate') }).click();
  await expect(dialog).toBeHidden();

  const table = page.getByRole('table', { name: t('routinesTitle') });
  const row = table.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(
    row.getByText(t('routineStatusActive'), { exact: true }),
  ).toBeVisible();

  await row
    .getByRole('button', { name: t('routinePauseAria', { name }) })
    .click();
  await expect(
    row.getByText(t('routineStatusPaused'), { exact: true }),
  ).toBeVisible();
  await expect(
    row.getByRole('button', { name: t('routineRunAria', { name }) }),
  ).toBeDisabled();

  await row
    .getByRole('button', { name: t('routineResumeAria', { name }) })
    .click();
  await expect(
    row.getByText(t('routineStatusActive'), { exact: true }),
  ).toBeVisible();
});
