import { createHash } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { schema, seedWorkspace } from '@agents-yard/db';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import { createAuth } from './auth';

export async function seedDevWorkspace({
  db,
  secret,
  baseURL,
  runnerToken,
  password,
  email = process.env.SEED_EMAIL || 'dev@agents.yard',
  name = process.env.SEED_NAME || 'Dev',
  timezone = process.env.SEED_TIMEZONE || 'America/Sao_Paulo',
  log = console.log,
}: {
  db: Db;
  secret: string;
  baseURL: string;
  runnerToken: string;
  password: string;
  /** Login do dono criado pelo seed. Padrão: `SEED_EMAIL`/`SEED_NAME` ou o usuário de desenvolvimento. */
  email?: string;
  name?: string;
  /** Fuso da org criada (IANA; inválido vira UTC). Padrão: `SEED_TIMEZONE` ou America/Sao_Paulo. */
  timezone?: string;
  log?: (message: string) => void;
}) {
  if (!runnerToken) throw new Error('RUNNER_TOKEN is required to seed');
  if (!password) throw new Error('SEED_PASSWORD is required to seed');
  let [existing] = await db
    .select()
    .from(schema.user)
    .where(eq(schema.user.email, email));
  if (!existing) {
    const auth = createAuth({
      db,
      secret,
      baseURL,
      trustedOrigins: [baseURL, 'http://localhost:5173'],
      rateLimit: false,
      disableSignUp: false,
    });
    const response = await auth.handler(
      new Request(`${baseURL}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseURL },
        body: JSON.stringify({ name, email, password }),
      }),
    );
    if (!response.ok)
      throw new Error(
        `Better Auth seed signup failed: ${await response.text()}`,
      );
    [existing] = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, email));
  }
  if (!existing)
    throw new Error('Better Auth did not create the development user');
  // Senha de dev segue o SEED_PASSWORD atual (trocar no .env e rodar o seed de novo funciona).
  const [credential] = await db
    .select()
    .from(schema.account)
    .where(
      and(
        eq(schema.account.userId, existing.id),
        eq(schema.account.providerId, 'credential'),
      ),
    );
  if (
    credential?.password &&
    !(await verifyPassword({ hash: credential.password, password }))
  )
    await db
      .update(schema.account)
      .set({ password: await hashPassword(password), updatedAt: new Date() })
      .where(eq(schema.account.id, credential.id));
  const workspace = await seedWorkspace(db, {
    ownerUserId: existing.id,
    runnerTokenHash: createHash('sha256').update(runnerToken).digest('hex'),
    timezone,
  });
  const instructions =
    'Você pode criar e editar arquivos na sua pasta de trabalho e rodar comandos para realizar tarefas. Use ask_user quando faltar uma informação que só a pessoa pode fornecer. Explique brevemente o que estiver fazendo e aguarde aprovação para ações sensíveis.';
  await db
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
  log(`Dev login: ${email} / ${password}`);
  log(
    `Runner: cd runner && RUNNER_TOKEN=${runnerToken} RUNNER_URL=${baseURL.replace(/^http/, 'ws')}/api/runner go run .`,
  );
  return { userId: existing.id, ...workspace };
}
