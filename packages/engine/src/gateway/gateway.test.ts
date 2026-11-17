import { expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { eq } from 'drizzle-orm';
import { createToolGateway } from './gateway';
import { createEngineFixture } from '../test-utils';

async function runningContext(f: Awaited<ReturnType<typeof createEngineFixture>>, status = 'running') {
  const messageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: messageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body: 'start',
    hop: 0,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId: messageId,
    status,
    hop: 1,
    turnSeq: 1,
    transcript: { version: 1, turns: [] },
  });
  return {
    orgId: f.orgId,
    runId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMemberId: f.memberId,
    turnSeq: 1,
  };
}

it('A3: ask creates one pending approval, step and event, and repeated requests reuse it', async () => {
  const f = await createEngineFixture();
  try {
    const ctx = await runningContext(f);
    const events: unknown[] = [];
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish: (event) => events.push(event) },
    });
    const req = { tool: 'Read', input: { file_path: '/etc/hosts' }, workdir: '/work/agent', home: '/home/runner' };
    const first = await gateway.permission(ctx, req);
    const second = await gateway.permission(ctx, req);
    expect(first).toEqual({
      behavior: 'deny',
      message: expect.stringContaining('Pedi aprovação para:'),
    });
    expect(second).toEqual(first);
    expect(await f.db.select().from(schema.approvals)).toHaveLength(1);
    expect(await f.db.select().from(schema.agentRunSteps)).toHaveLength(1);
    expect(events).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('A4: an approved action is allowed once and a later repeat asks again', async () => {
  const f = await createEngineFixture();
  try {
    const ctx = await runningContext(f);
    const gateway = createToolGateway({ db: f.db, queue: f.queue, events: { publish() {} } });
    const req = { tool: 'Read', input: { file_path: '/etc/hosts' }, workdir: '/work/agent', home: '/home/runner' };
    await gateway.permission(ctx, req);
    const [approval] = await f.db.select().from(schema.approvals);
    await gateway.decideApproval({ orgId: f.orgId, approvalId: approval!.id, memberId: f.memberId, decision: 'approve' });
    expect(await gateway.permission(ctx, req)).toEqual({ behavior: 'allow', updatedInput: req.input });
    const [used] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.id, approval!.id));
    expect(used?.executedAt).toBeInstanceOf(Date);
    expect((await gateway.permission(ctx, req)).behavior).toBe('deny');
    expect(await f.db.select().from(schema.approvals)).toHaveLength(2);
  } finally {
    await f.close();
  }
});
