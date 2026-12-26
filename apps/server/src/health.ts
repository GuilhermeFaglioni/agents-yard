import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const deployState = z.object({
  commit: z.string(),
  resultado: z.enum(['aplicando', 'ok', 'falhou']),
  etapa: z.string(),
  em: z.string(),
});

/** Saúde pública: versão no ar e última publicação (spec passo-15/01), para o workflow Publicar conferir. */
export async function healthPayload(input: {
  APP_VERSION?: string | undefined;
  DEPLOY_STATE_FILE?: string | undefined;
}) {
  const deploy = await readDeployState(input.DEPLOY_STATE_FILE);
  return {
    status: 'ok' as const,
    ...(input.APP_VERSION ? { version: input.APP_VERSION } : {}),
    ...(deploy ? { deploy } : {}),
  };
}

async function readDeployState(path: string | undefined) {
  if (!path) return undefined;
  try {
    return deployState.safeParse(JSON.parse(await readFile(path, 'utf8'))).data;
  } catch {
    return undefined;
  }
}
