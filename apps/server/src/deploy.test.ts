import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const installerPath = new URL('../../../deploy/instalar.sh', import.meta.url);
const applyPath = new URL('../../../deploy/aplicar.sh', import.meta.url);
const installer = readFileSync(installerPath, 'utf8');
const apply = readFileSync(applyPath, 'utf8');

it('A13: instalador usa código de cadastro e aplicador preserva seed legado', () => {
  expect(installer).not.toContain('SEED_PASSWORD');
  expect(installer).not.toContain('perguntar EMAIL');
  expect(installer).not.toContain('perguntar NOME');
  expect(installer).toContain('SETUP_CODE');
  expect(installer).toContain('/setup#code=');
  expect(apply).toMatch(/if grep -qE .*SEED_PASSWORD.*; then[\s\S]*seed-cli\.ts/);
  expect(apply).toContain('select count(*) from machines');

  for (const path of [installerPath, applyPath]) {
    expect(spawnSync('bash', ['-n', path.pathname]).status).toBe(0);
  }
});
