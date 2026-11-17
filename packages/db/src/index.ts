import { PGlite } from '@electric-sql/pglite';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import * as schema from './schema';

const connectionString =
  process.env.DATABASE_URL ??
  'postgres://agents_yard:agents_yard@localhost:5432/agents_yard';
export const pool = new Pool({ connectionString });
export const db = createDb(pool);
export function createDb(
  connection: Pool,
): ReturnType<typeof drizzle<typeof schema>>;
export function createDb(
  connection: PGlite,
): ReturnType<typeof drizzlePglite<typeof schema>>;
export function createDb(connection: Pool | PGlite) {
  return connection instanceof PGlite
    ? drizzlePglite(connection, { schema })
    : drizzle(connection, { schema });
}
export const newId = () => Bun.randomUUIDv7();

export async function seedWorkspace(
  database:
    | ReturnType<typeof drizzle<typeof schema>>
    | ReturnType<typeof drizzlePglite<typeof schema>>,
  {
    ownerUserId,
    runnerTokenHash,
  }: { ownerUserId: string; runnerTokenHash: string },
) {
  await database
    .insert(schema.organizations)
    .values({
      id: newId(),
      name: 'Agents Yard',
      slug: 'yard',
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
      instructions: 'Ajude com tarefas e dúvidas do workspace.',
      brain: 'claude_code',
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
export { schema };
