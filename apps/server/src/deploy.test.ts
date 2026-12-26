import { expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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
  const seedGuardStart = apply.indexOf('if [ -z "$anterior" ] && grep -qE');
  const seedGuardEnd = apply.indexOf('\nfi', seedGuardStart);
  expect(seedGuardStart).toBeGreaterThanOrEqual(0);
  expect(apply.slice(seedGuardStart, seedGuardEnd)).toContain('SEED_PASSWORD');
  expect(apply.slice(seedGuardStart, seedGuardEnd)).toContain('seed-cli.ts');
  const machineGuardStart = apply.indexOf(
    'if tem_maquina "$commit"',
    seedGuardEnd,
  );
  const machineGuardEnd = apply.indexOf('\nfi', machineGuardStart);
  expect(machineGuardStart).toBeGreaterThan(seedGuardEnd);
  expect(apply.slice(machineGuardStart, machineGuardEnd)).toContain(
    'runner_online',
  );

  expect(apply).toContain('/usr/local/bin/agents-yard');
  const commandPath = new URL('../../../deploy/agents-yard', import.meta.url);
  for (const path of [installerPath, applyPath, commandPath]) {
    expect(spawnSync('/bin/bash', ['-n', fileURLToPath(path)]).status).toBe(0);
  }
});

it.each([
  ['return 1', 0],
  ['echo', 0],
  ['echo 1', 0],
  ['echo 0', 1],
  ['echo 0; return 1', 0],
])(
  'A13: contagem de máquinas "%s" só dispensa o runner se for zero de verdade',
  (sql, code) => {
    const start = apply.indexOf('tem_maquina() {');
    expect(start).toBeGreaterThan(0);
    const body = apply.slice(start, apply.indexOf('\n}', start) + 2);
    const run = spawnSync('/bin/bash', [
      '-c',
      `sleep() { :; }; sql() { ${sql}; }; ${body}; tem_maquina x`,
    ]);
    expect(run.status).toBe(code);
  },
);

it.each([
  ['banco presente e cópia boa', 'echo 1', 'true', 0],
  ['banco presente e cópia com erro', 'echo 1', 'false', 1],
  ['banco já removido', 'echo 0', 'false', 0],
  ['consulta com erro', 'return 1', 'true', 1],
])(
  'A13: volta só restaura depois de guardar o banco: %s',
  (_, consulta, copia, code) => {
    const start = apply.indexOf('guardar_descartado() {');
    expect(start).toBeGreaterThan(0);
    const body = apply.slice(start, apply.indexOf('\n}', start) + 2);
    const run = spawnSync('/bin/bash', [
      '-c',
      `RAIZ=/x commit=abc; compose() { ${consulta}; }; copiar_banco() { ${copia}; }; ${body}; guardar_descartado x`,
    ]);
    expect(run.status).toBe(code);
    // Toda restauração passa antes por guardar.
    const chamadas = apply
      .split('\n')
      .filter((l) => /\brestaurar "/.test(l) && !l.includes('restaurar() {'));
    expect(chamadas.length).toBeGreaterThan(0);
    for (const l of chamadas) expect(l).toContain('guardar_descartado');
  },
);
