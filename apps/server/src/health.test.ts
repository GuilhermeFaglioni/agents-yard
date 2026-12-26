import { expect, it } from 'bun:test';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { healthPayload } from './health';

const file = async (content: string) => {
  const path = join(await mkdtemp(join(tmpdir(), 'health-')), 'estado.json');
  await writeFile(path, content);
  return path;
};

it('A1: sem variáveis a saúde responde só o status', async () => {
  expect(await healthPayload({})).toEqual({ status: 'ok' });
  expect(
    await healthPayload({ APP_VERSION: '', DEPLOY_STATE_FILE: '' }),
  ).toEqual({ status: 'ok' });
});

it('A1: mostra a versão e a última publicação, sem campos extras', async () => {
  const path = await file(
    JSON.stringify({
      commit: 'abc123',
      resultado: 'falhou',
      etapa: 'migrar',
      em: '2026-12-26T10:00:00Z',
      segredo: 'nao pode sair',
    }),
  );
  expect(
    await healthPayload({ APP_VERSION: 'def456', DEPLOY_STATE_FILE: path }),
  ).toEqual({
    status: 'ok',
    version: 'def456',
    deploy: {
      commit: 'abc123',
      resultado: 'falhou',
      etapa: 'migrar',
      em: '2026-12-26T10:00:00Z',
    },
  });
});

it('A1: arquivo ausente ou inválido não derruba a saúde', async () => {
  for (const path of [
    '/nao/existe.json',
    await file('{quebrado'),
    await file('null'),
    await file('{"commit": 1}'),
  ])
    expect(await healthPayload({ DEPLOY_STATE_FILE: path })).toEqual({
      status: 'ok',
    });
});
