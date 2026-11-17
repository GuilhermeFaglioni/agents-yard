import { createHash } from 'node:crypto';
import type { Db } from '@agents-yard/db';
import { schema, seedWorkspace } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createAuth } from './auth';

export async function seedDevWorkspace({
  db,
  secret,
  baseURL,
  runnerToken,
  password,
  log = console.log,
}: {
  db: Db;
  secret: string;
  baseURL: string;
  runnerToken: string;
  password: string;
  log?: (message: string) => void;
}) {
  if (!runnerToken) throw new Error('RUNNER_TOKEN is required to seed');
  if (!password) throw new Error('SEED_PASSWORD is required to seed');
  const email = 'dev@agents.yard';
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
        body: JSON.stringify({ name: 'Dev', email, password }),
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
  const workspace = await seedWorkspace(db, {
    ownerUserId: existing.id,
    runnerTokenHash: createHash('sha256').update(runnerToken).digest('hex'),
  });
  const instructions =
    'Você pode criar e editar arquivos na sua pasta de trabalho e rodar comandos para realizar tarefas. Use ask_user quando faltar uma informação que só a pessoa pode fornecer. Explique brevemente o que estiver fazendo e aguarde aprovação para ações sensíveis.';
  await db
    .update(schema.agents)
    .set({ instructions })
    .where(eq(schema.agents.id, workspace.agentId));
  log(`Dev login: ${email} / ${password}`);
  log(
    `Runner: cd runner && RUNNER_TOKEN=${runnerToken} RUNNER_URL=${baseURL.replace(/^http/, 'ws')}/api/runner go run .`,
  );
  return { userId: existing.id, ...workspace };
}
