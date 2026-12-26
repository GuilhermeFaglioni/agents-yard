import { marker, replies } from '../fake-runner/plan';
import {
  AGENT_TIMEOUT,
  channelLog,
  expect,
  RUNNER_OFF_REASON,
  runnerOff,
  sendMessage,
  test,
  uid,
} from '../helpers';
import { t } from '../i18n';

// Runner Go real conectado à API, com o CLI falso (`e2e/fake-runner`) no lugar do Claude Code.
test.skip(runnerOff, RUNNER_OFF_REASON);

test('A12: @yardie responde no canal pelo runner', async ({
  signedIn: page,
}) => {
  const id = uid();
  await sendMessage(page, `@yardie ${marker('responder', id)}`);
  await expect(
    channelLog(page)
      .getByRole('article')
      .filter({ hasText: replies.echo(id) }),
  ).toBeVisible({ timeout: AGENT_TIMEOUT });
});

test('A13: o pedido de aprovação aparece no canal e Aprovar leva à resposta final', async ({
  signedIn: page,
}) => {
  const id = uid();
  await sendMessage(page, `@yardie ${marker('aprovar', id)}`);
  const log = channelLog(page);
  const approve = log.getByRole('button', { name: t('approve') }).last();
  await expect(approve).toBeVisible({ timeout: AGENT_TIMEOUT });
  await expect(log.getByText(t('approvalHeading')).last()).toBeVisible();
  await approve.click();
  await expect(
    log.getByRole('article').filter({ hasText: replies.approved(id) }),
  ).toBeVisible({ timeout: AGENT_TIMEOUT });
});

test('A14: run que falha mostra Tentar de novo; clicar reexecuta e a resposta aparece', async ({
  signedIn: page,
}) => {
  const id = uid();
  const text = `@yardie ${marker('falhar-uma-vez', id)}`;
  await sendMessage(page, text);
  const log = channelLog(page);
  const failed = log
    .getByRole('article')
    .filter({ has: page.getByRole('button', { name: t('runRetry') }) })
    .last();
  await expect(failed).toBeVisible({ timeout: AGENT_TIMEOUT });
  await expect(failed.getByText(t('agentFailed'))).toBeVisible();
  await failed.getByRole('button', { name: t('runRetry') }).click();
  await expect(
    log.getByRole('article').filter({ hasText: replies.recovered(id) }),
  ).toBeVisible({ timeout: AGENT_TIMEOUT });
});
