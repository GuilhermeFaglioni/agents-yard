import {
  containing,
  expect,
  RUNNER_OFF_REASON,
  runnerOff,
  test,
  uid,
} from '../helpers';
import { t } from '../i18n';

test.skip(runnerOff, RUNNER_OFF_REASON);

test('A11: em Arquivos sobe um texto, mostra a prévia, apaga e cria uma pasta', async ({
  signedIn: page,
}) => {
  const id = uid();
  const fileName = `nota-${id}.txt`;
  const content = `Conteúdo do E2E ${id}`;
  await page.getByRole('link', { name: t('filesNavAll') }).click();
  await expect(page).toHaveURL(/\/files/);
  // A raiz pode estar vazia (o estado vazio repete as ações): vale o primeiro botão.
  await page
    .getByRole('button', { name: containing(t('filesUpload')) })
    .first()
    .click();
  const upload = page.getByRole('dialog', { name: t('filesUpload') });
  await upload.getByLabel(t('filesUploadChoose')).setInputFiles({
    name: fileName,
    mimeType: 'text/plain',
    buffer: Buffer.from(content),
  });
  await upload
    .getByRole('button', { name: t('filesUploadN', { count: 1 }) })
    .click();
  await expect(upload).toBeHidden();

  const tree = page.getByRole('tree');
  const item = tree.getByRole('treeitem', { name: containing(fileName) });
  await item.click();
  await expect(page.getByText(content)).toBeVisible();

  await page
    .getByRole('button', { name: t('filesDelete'), exact: true })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: t('filesDelete'), exact: true })
    .click();
  await expect(item).toHaveCount(0);

  const folder = `pasta-${id}`;
  await page
    .getByRole('button', { name: containing(t('filesNewFolder')) })
    .first()
    .click();
  const create = page.getByRole('dialog', { name: t('filesNewFolder') });
  await create.getByLabel(t('filesFolderName')).fill(folder);
  await create.getByRole('button', { name: t('filesCreateFolder') }).click();
  await expect(create).toBeHidden();
  await expect(
    tree.getByRole('treeitem', { name: containing(folder) }),
  ).toBeVisible();
});
