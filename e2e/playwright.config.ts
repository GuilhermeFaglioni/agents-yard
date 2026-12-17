import { defineConfig } from '@playwright/test';
import { buildConfig } from './lib/config';
import { resolvePorts } from './lib/ports';

/** Suíte E2E: ver e2e/README.md e docs/specs/passo-12/17-e2e-ci.md. */
// Resolve uma vez e grava no ambiente: os workers (processos filhos) e a pilha leem as mesmas portas.
const ports = resolvePorts(process.env);
process.env.E2E_API_PORT = String(ports.api);
process.env.E2E_WEB_PORT = String(ports.web);

export default defineConfig(buildConfig({ env: process.env, ports }));
