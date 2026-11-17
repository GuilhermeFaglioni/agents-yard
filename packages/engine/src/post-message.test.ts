import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { createEngine, MemoryJobQueue } from './index';

it('A1: postMessage cria mensagem, execução e job com chave por tentativa', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId(),
      userId = newId(),
      memberId = newId(),
      channelId = newId();
    const agentId = newId(),
      machineId = newId();
    await db
      .insert(schema.user)
      .values({ id: userId, name: 'Owner', email: 'owner@test' });
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Yard', slug: 'yard' });
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId, role: 'owner' });
    await db
      .insert(schema.channels)
      .values({ id: channelId, orgId, name: 'geral' });
    await db.insert(schema.machines).values({
      id: machineId,
      orgId,
      name: 'local',
      tokenHash: 'a'.repeat(64),
    });
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: 'Ajude.',
      brain: 'claude_code',
      machineId,
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, memberId },
      { id: newId(), orgId, channelId, agentId },
    ]);
    const queue = new MemoryJobQueue();
    const engine = createEngine({
      db,
      queue,
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    const result = await engine.postMessage({
      orgId,
      channelId,
      author: { kind: 'member', memberId },
      body: 'oi @yardie',
    });
    expect(result.message.body).toBe('oi @yardie');
    expect(result.runs).toHaveLength(1);
    expect(result.runs[0]?.status).toBe('queued');
    expect(queue.jobs[0]?.jobKey).toBe(`run:${result.runs[0]?.id}:1`);
  } finally {
    await db.$client.close();
  }
});

it('A2: falha no enfileiramento desfaz mensagem e execução', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId(),
      userId = newId(),
      memberId = newId(),
      channelId = newId();
    const agentId = newId();
    await db
      .insert(schema.user)
      .values({ id: userId, name: 'Owner', email: 'owner2@test' });
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Yard', slug: 'yard2' });
    await db
      .insert(schema.members)
      .values({ id: memberId, orgId, userId, role: 'owner' });
    await db
      .insert(schema.channels)
      .values({ id: channelId, orgId, name: 'geral' });
    await db.insert(schema.agents).values({
      id: agentId,
      orgId,
      name: 'Yardie',
      handle: 'yardie',
      instructions: '',
      brain: 'claude_code',
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, memberId },
      { id: newId(), orgId, channelId, agentId },
    ]);
    const engine = createEngine({
      db,
      queue: {
        async enqueue() {
          throw new Error('queue down');
        },
      },
      brainFor: () => {
        throw new Error('unused');
      },
      events: { publish() {} },
    });
    await expect(
      engine.postMessage({
        orgId,
        channelId,
        author: { kind: 'member', memberId },
        body: '@yardie',
      }),
    ).rejects.toThrow('queue down');
    expect(await db.select().from(schema.messages)).toHaveLength(0);
    expect(await db.select().from(schema.agentRuns)).toHaveLength(0);
  } finally {
    await db.$client.close();
  }
});

