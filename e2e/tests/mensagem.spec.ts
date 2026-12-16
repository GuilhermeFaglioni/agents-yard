import { expect, test, uid } from '../helpers';

test('A3: escolher @yardie no seletor de menção e enviar publica a mensagem com a menção', async ({
  signedIn: page,
}) => {
  const text = `tudo bem? ${uid()}`;
  const composer = page.getByRole('combobox', { name: 'Mensagem' });
  await composer.fill('oi @yar');
  await expect(
    page.getByRole('listbox', { name: 'Agentes do canal' }),
  ).toBeVisible();
  await page.getByRole('option', { name: /@yardie/ }).click();
  await expect(composer).toHaveValue(/@yardie/);
  await composer.pressSequentially(text);
  await page.getByRole('button', { name: 'Enviar' }).click();
  const log = page.getByRole('log', { name: 'Mensagens do canal' });
  await expect(
    log.getByRole('article').filter({ hasText: `@yardie ${text}` }),
  ).toBeVisible();
});
