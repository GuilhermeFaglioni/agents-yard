/**
 * `bun run test` chama isto no fim: a suíte Playwright só roda com `E2E=1`, porque precisa de Chromium e de
 * Postgres (spec docs/specs/passo-12/17-e2e-ci.md, R6). Sem a flag, avisa e sai com sucesso.
 */
export const shouldRunE2E = (env: Record<string, string | undefined>) =>
  env.E2E === '1';

if (import.meta.main) {
  if (!shouldRunE2E(process.env)) {
    console.log(
      'E2E (Playwright) pulado: rode com E2E=1 bun run test, ou bun run test:e2e.',
    );
    process.exit(0);
  }
  const result = Bun.spawnSync(['bun', 'run', 'e2e'], {
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  process.exit(result.exitCode ?? 1);
}
