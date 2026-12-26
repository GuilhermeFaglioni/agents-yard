import type { Db } from '@agents-yard/db';
import { schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createAuth } from './auth';

export type ContaCliDeps = {
  db: Db;
  secret: string;
  baseURL: string;
  trustedOrigins: string[];
  setupCode?: string;
};

export type ContaCliResult = { exitCode: number; output: string };

const failure = (output: string): ContaCliResult => ({ exitCode: 1, output });

function endpoint(baseURL: string, path: string) {
  return new URL(path, `${baseURL.replace(/\/+$/, '')}/`).toString();
}

export async function linkSenha({
  db,
  secret,
  baseURL,
  trustedOrigins,
  email,
}: ContaCliDeps & { email?: string }): Promise<ContaCliResult> {
  let targetEmail = email?.trim();
  if (!targetEmail) {
    const users = await db
      .select({ email: schema.user.email })
      .from(schema.user)
      .orderBy(schema.user.email);
    if (users.length === 0)
      return failure('Não há pessoa cadastrada para recuperar a senha.');
    if (users.length > 1)
      return failure(
        `Informe um e-mail. Pessoas cadastradas:\n${users.map(({ email: value }) => value).join('\n')}`,
      );
    targetEmail = users[0]?.email;
  }
  if (!targetEmail)
    return failure('Não foi possível identificar a pessoa cadastrada.');

  let resetToken: string | undefined;
  const auth = createAuth({
    db,
    secret,
    baseURL,
    trustedOrigins,
    rateLimit: false,
    sendResetPassword: async ({ token }) => {
      resetToken = token;
    },
  });
  const response = await auth.handler(
    new Request(endpoint(baseURL, '/api/auth/request-password-reset'), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: new URL(baseURL).origin,
      },
      body: JSON.stringify({ email: targetEmail }),
    }),
  );
  if (!response.ok || !resetToken)
    return failure('E-mail não encontrado ou não foi possível gerar o link.');

  const url = new URL('/reset-password', baseURL);
  url.hash = `code=${resetToken}`;
  return { exitCode: 0, output: url.toString() };
}

export async function linkCadastro({
  db,
  baseURL,
  setupCode,
}: Pick<ContaCliDeps, 'db' | 'baseURL' | 'setupCode'>): Promise<ContaCliResult> {
  if (!setupCode)
    return failure('O cadastro inicial não está habilitado nesta instalação.');
  const [member] = await db
    .select({ id: schema.members.id })
    .from(schema.members)
    .limit(1);
  if (member)
    return failure('O cadastro inicial já foi concluído.');
  const url = new URL('/setup', baseURL);
  url.hash = `code=${setupCode}`;
  return { exitCode: 0, output: url.toString() };
}

export async function runContaCli(
  args: string[],
  deps: ContaCliDeps,
): Promise<ContaCliResult> {
  const [command, email, ...extra] = args;
  if (extra.length > 0)
    return failure('Uso: conta-cli link-senha [e-mail] | link-cadastro');
  if (command === 'link-senha')
    return linkSenha({ ...deps, ...(email === undefined ? {} : { email }) });
  if (command === 'link-cadastro' && email === undefined)
    return linkCadastro(deps);
  return failure('Uso: conta-cli link-senha [e-mail] | link-cadastro');
}

if (import.meta.main) {
  const [{ db, pool }, { env, trustedOriginsFor }] = await Promise.all([
    import('@agents-yard/db'),
    import('./env'),
  ]);
  try {
    const trustedOrigins = trustedOriginsFor({
      BETTER_AUTH_URL: env.BETTER_AUTH_URL,
      WEB_ORIGIN: Bun.env.WEB_ORIGIN,
    });
    const result = await runContaCli(process.argv.slice(2), {
      db,
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      trustedOrigins,
      ...(Bun.env.SETUP_CODE ? { setupCode: Bun.env.SETUP_CODE } : {}),
    });
    console.log(result.output);
    process.exitCode = result.exitCode;
  } catch {
    console.error('Não foi possível executar o comando da conta.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
