import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import * as schema from './schema';
import { resolveTimeZone } from './timezone';

export {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  resolveTimeZone,
} from './timezone';

const connectionString =
  process.env.DATABASE_URL ??
  'postgres://agents_yard:agents_yard@localhost:5432/agents_yard';
export const pool = new Pool({ connectionString });
export const db = createDb(pool);
/** Cliente Drizzle com o esquema, independente do driver (pg em produção, PGlite nos testes). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/** Produção: pool `pg`. Para testes use `createTestDb` de `@agents-yard/db/testing`,
 * que monta o mesmo `Db` sobre PGlite sem levar o PGlite para o bundle do servidor. */
export function createDb(connection: Pool): Db {
  return drizzle(connection, { schema });
}
export const newId = () => Bun.randomUUIDv7();

export async function seedWorkspace(
  database: Db,
  {
    ownerUserId,
    runnerTokenHash,
    timezone,
  }: { ownerUserId: string; runnerTokenHash: string; timezone?: string },
) {
  await database
    .insert(schema.organizations)
    .values({
      id: newId(),
      name: 'Agents Yard',
      slug: 'yard',
      timezone: resolveTimeZone(timezone),
    })
    .onConflictDoNothing();
  const [org] = await database
    .select({ id: schema.organizations.id })
    .from(schema.organizations)
    .where(eq(schema.organizations.slug, 'yard'));
  if (!org) throw new Error('Failed to create seed organization');

  await database
    .insert(schema.members)
    .values({
      id: newId(),
      orgId: org.id,
      userId: ownerUserId,
      role: 'owner',
    })
    .onConflictDoNothing();
  const [member] = await database
    .select({ id: schema.members.id })
    .from(schema.members)
    .where(
      and(
        eq(schema.members.orgId, org.id),
        eq(schema.members.userId, ownerUserId),
      ),
    );
  if (!member) throw new Error('Failed to create seed owner member');

  await database
    .insert(schema.channels)
    .values({
      id: newId(),
      orgId: org.id,
      name: 'geral',
    })
    .onConflictDoNothing();
  const [channel] = await database
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(
      and(eq(schema.channels.orgId, org.id), eq(schema.channels.name, 'geral')),
    );
  if (!channel) throw new Error('Failed to create seed channel');

  await database
    .insert(schema.machines)
    .values({
      id: newId(),
      orgId: org.id,
      name: 'local',
      tokenHash: runnerTokenHash,
    })
    .onConflictDoNothing();
  const [machine] = await database
    .select({ id: schema.machines.id })
    .from(schema.machines)
    .where(
      and(eq(schema.machines.orgId, org.id), eq(schema.machines.name, 'local')),
    );
  if (!machine) throw new Error('Failed to create seed machine');

  await database
    .insert(schema.agents)
    .values({
      id: newId(),
      orgId: org.id,
      name: 'Yardie',
      handle: 'yardie',
      description:
        'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo',
      instructions: 'Ajude com tarefas e dúvidas do workspace.',
      brain: 'claude_code',
      role: 'workspace_bot',
      machineId: machine.id,
    })
    .onConflictDoNothing();
  const [agent] = await database
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(
      and(eq(schema.agents.orgId, org.id), eq(schema.agents.handle, 'yardie')),
    );
  if (!agent) throw new Error('Failed to create seed agent');

  await database
    .insert(schema.channelMembers)
    .values([
      {
        id: newId(),
        orgId: org.id,
        channelId: channel.id,
        memberId: member.id,
      },
      { id: newId(), orgId: org.id, channelId: channel.id, agentId: agent.id },
    ])
    .onConflictDoNothing();

  return {
    orgId: org.id,
    memberId: member.id,
    channelId: channel.id,
    machineId: machine.id,
    agentId: agent.id,
  };
}
export type { TaskBlocker, TaskCriterion } from './schema';
export { schema };
