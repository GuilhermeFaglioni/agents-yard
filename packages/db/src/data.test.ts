import { expect, it } from 'bun:test';
import { schema } from './index';
import { createTestDb } from './testing';

it('A1: todas as tabelas do passo aceitam uma linha válida', async () => {
  const db = await createTestDb();
  try {
    const id = (name: string) => `${name}-id`;
    await db.insert(schema.user).values({
      id: id('user'),
      name: 'Owner',
      email: 'owner@example.test',
    });
    await db.insert(schema.organizations).values({
      id: id('org'),
      name: 'Yard',
      slug: 'yard',
    });
    await db.insert(schema.members).values({
      id: id('member'),
      orgId: id('org'),
      userId: id('user'),
      role: 'owner',
    });
    await db.insert(schema.channels).values({
      id: id('channel'),
      orgId: id('org'),
      name: 'geral',
    });
    await db.insert(schema.machines).values({
      id: id('machine'),
      orgId: id('org'),
      name: 'local',
      tokenHash: 'a'.repeat(64),
    });
    await db.insert(schema.agents).values({
      id: id('agent'),
      orgId: id('org'),
      name: 'Yardie',
      handle: 'yardie',
      instructions: 'Ajude a equipe.',
      brain: 'claude_code',
      machineId: id('machine'),
    });
    await db.insert(schema.channelMembers).values([
      { id: id('channel-member'), orgId: id('org'), channelId: id('channel'), memberId: id('member') },
      { id: id('channel-agent'), orgId: id('org'), channelId: id('channel'), agentId: id('agent') },
    ]);
    await db.insert(schema.messages).values({
      id: id('message'),
      orgId: id('org'),
      channelId: id('channel'),
      authorKind: 'member',
      authorMemberId: id('member'),
      body: 'Olá',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: id('run'),
      orgId: id('org'),
      agentId: id('agent'),
      channelId: id('channel'),
      triggerMessageId: id('message'),
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.agentRunSteps).values({
      id: id('step'),
      orgId: id('org'),
      runId: id('run'),
      seq: 1,
      kind: 'context',
      data: {},
    });
    await db.insert(schema.usageRecords).values({
      id: id('usage'),
      orgId: id('org'),
      agentId: id('agent'),
      runId: id('run'),
      kind: 'agent',
      source: 'plan',
      model: 'claude-code',
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: '0',
      partial: false,
    });

    expect(await db.select().from(schema.usageRecords)).toHaveLength(1);
    expect(await db.select().from(schema.agentRunSteps)).toHaveLength(1);
    expect(await db.select().from(schema.agentRuns)).toHaveLength(1);
    expect(await db.select().from(schema.messages)).toHaveLength(1);
    expect(await db.select().from(schema.channelMembers)).toHaveLength(2);
    expect(await db.select().from(schema.agents)).toHaveLength(1);
    expect(await db.select().from(schema.machines)).toHaveLength(1);
    expect(await db.select().from(schema.channels)).toHaveLength(1);
    expect(await db.select().from(schema.members)).toHaveLength(1);
  } finally {
    await db.$client.close();
  }
});
