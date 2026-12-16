import { createAgent, expect, test, uid } from '../helpers';

test('A5: aba Objetivos cria, conclui e remove um objetivo do agente', async ({
  signedIn: page,
}) => {
  const id = uid();
  const name = `Meta ${id}`;
  await createAgent(page, name, `meta${id}`);
  await expect(page).toHaveURL(/\/agents\?.*id=/);
  await page.getByRole('tab', { name: 'Objetivos' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Objetivos' });

  const goal = `Zerar a fila ${id}`;
  await panel.getByRole('textbox', { name: 'Novo objetivo' }).fill(goal);
  await panel.getByRole('button', { name: 'Adicionar' }).click();
  const done = panel.getByRole('checkbox', {
    name: `Marcar como concluído: ${goal}`,
  });
  await expect(done).toBeVisible();

  await done.click(); // o item muda de rótulo e de lista ao concluir; por isso click e não check
  await expect(
    panel.getByRole('checkbox', { name: `Reativar: ${goal}` }),
  ).toBeChecked();
  await expect(
    panel.getByRole('heading', { name: 'Concluídos' }),
  ).toBeVisible();

  await panel
    .getByRole('button', { name: `Remover objetivo: ${goal}` })
    .click();
  await page
    .getByRole('alertdialog')
    .filter({ has: page.getByRole('heading', { name: 'Remover objetivo?' }) })
    .getByRole('button', { name: 'Remover' })
    .click();
  await expect(
    panel.getByRole('checkbox', { name: new RegExp(goal) }),
  ).toHaveCount(0);
});
