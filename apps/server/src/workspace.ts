import { createHash } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { schema, seedWorkspace } from '@agents-yard/db';
import { eq } from 'drizzle-orm';

export async function createOwnerWorkspace({
  db,
  ownerUserId,
  runnerToken,
  timezone,
}: {
  db: Db;
  ownerUserId: string;
  runnerToken: string;
  timezone?: string;
}) {
  if (!runnerToken) throw new Error('RUNNER_TOKEN is required to seed');

  return db.transaction(async (tx) => {
    const workspace = await seedWorkspace(tx, {
      ownerUserId,
      runnerTokenHash: createHash('sha256').update(runnerToken).digest('hex'),
      ...(timezone ? { timezone } : {}),
    });
    const instructions =
      'Você pode criar e editar arquivos na sua pasta de trabalho e rodar comandos para realizar tarefas. Use ask_user quando faltar uma informação que só a pessoa pode fornecer. Explique brevemente o que estiver fazendo e aguarde aprovação para ações sensíveis.';
    await tx
      .update(schema.agents)
      .set({
        instructions,
        description:
          'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo',
        role: 'workspace_bot',
        model: process.env.SEED_AGENT_MODEL || null,
        effort: process.env.SEED_AGENT_EFFORT || 'low',
      })
      .where(eq(schema.agents.id, workspace.agentId));
    return workspace;
  });
}
