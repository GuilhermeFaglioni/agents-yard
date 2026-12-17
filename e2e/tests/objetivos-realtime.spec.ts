import { createAgent, expect, test, uid } from '../helpers';

test('GUI-29 A6: objetivo criado numa aba aparece na outra sem recarregar', async ({
  signedIn: page,
}) => {
  const id = uid();
  await createAgent(page, `Ao vivo ${id}`, `aovivo${id}`);
  await expect(page).toHaveURL(/\/agents\?.*id=/);
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.getByRole('tab', { name: 'Objetivos' }).click();
  const otherPanel = other.getByRole('tabpanel', { name: 'Objetivos' });
  await expect(otherPanel).toBeVisible();

  await page.getByRole('tab', { name: 'Objetivos' }).click();
  const panel = page.getByRole('tabpanel', { name: 'Objetivos' });
  const goal = `Meta ao vivo ${id}`;
  await panel.getByRole('textbox', { name: 'Novo objetivo' }).fill(goal);
  await panel.getByRole('button', { name: 'Adicionar' }).click();

  await expect(
    otherPanel.getByRole('checkbox', {
      name: `Marcar como concluído: ${goal}`,
    }),
  ).toBeVisible();
  await other.close();
});
