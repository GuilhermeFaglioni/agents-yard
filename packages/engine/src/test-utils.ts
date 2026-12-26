import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { type Brain, createEngine, MemoryJobQueue } from './index';
import type { EngineDeps } from './types';

export async function createEngineFixture(
  brainFor?: (agent: typeof schema.agents.$inferSelect) => Brain,
  extra: Pick<Partial<EngineDeps>, 'messaging' | 'inference'> = {},
) {
  const db = await createTestDb();
  const orgId = newId();
  const userId = newId();
  const memberId = newId();
  const outsiderMemberId = newId();
  const channelId = newId();
  const otherOrgId = newId();
  const otherChannelId = newId();
  const machineId = newId();
  const yardieId = newId();
  const outsiderAgentId = newId();
  const outsiderUserId = newId();
  await db.insert(schema.user).values([
    { id: userId, name: 'Member', email: `${userId}@test` },
    { id: outsiderUserId, name: 'Outsider', email: `${outsiderUserId}@test` },
  ]);
  await db.insert(schema.organizations).values([
    { id: orgId, name: 'Yard', slug: orgId },
    { id: otherOrgId, name: 'Other', slug: otherOrgId },
  ]);
  await db.insert(schema.members).values([
    { id: memberId, orgId, userId, role: 'owner' },
    { id: outsiderMemberId, orgId, userId: outsiderUserId, role: 'member' },
  ]);
  await db.insert(schema.channels).values([
    { id: channelId, orgId, name: 'geral' },
    { id: otherChannelId, orgId: otherOrgId, name: 'privado' },
  ]);
  await db
    .insert(schema.machines)
    .values({ id: machineId, orgId, name: 'local', tokenHash: machineId });
  await db.insert(schema.agents).values([
    {
      id: yardieId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: 'Ajude.',
      brain: 'claude_code',
      machineId,
    },
    {
      id: outsiderAgentId,
      orgId,
      name: 'Fora',
      handle: 'agente_de_fora',
      instructions: '',
      brain: 'claude_code',
      machineId,
    },
  ]);
  await db.insert(schema.channelMembers).values([
    { id: newId(), orgId, channelId, memberId },
    { id: newId(), orgId, channelId, agentId: yardieId },
    { id: newId(), orgId, channelId: otherChannelId, memberId },
  ]);
  const queue = new MemoryJobQueue();
  const events: unknown[] = [];
  const engine = createEngine({
    db,
    queue,
    brainFor:
      brainFor ??
      (() => {
        throw new Error('unused');
      }),
    events: {
      publish(event) {
        events.push(event);
      },
    },
    ...extra,
  });
  return {
    db,
    engine,
    queue,
    events,
    orgId,
    memberId,
    outsiderMemberId,
    channelId,
    otherOrgId,
    otherChannelId,
    yardieId,
    outsiderAgentId,
    async close() {
      await db.$client.close();
    },
  };
}
