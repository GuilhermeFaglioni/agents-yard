import { expect, it } from 'bun:test';
import { schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { loadMessage, loadRun } from './dto';

it('R5: DTOs carregam o motivo da execução e a raiz da cadeia', async () => {
  const db = await createTestDb();
  try {
    await db.insert(schema.organizations).values({
      id: 'org-dto',
      name: 'DTO',
      slug: 'dto',
    });
    await db.insert(schema.channels).values({
      id: 'channel-dto',
      orgId: 'org-dto',
      name: 'dto',
    });
    await db.insert(schema.agents).values({
      id: 'agent-dto',
      orgId: 'org-dto',
      name: 'DTO',
      handle: 'dto',
      instructions: 'DTO',
      brain: 'claude_code',
    });
    await db.insert(schema.user).values({
      id: 'user-dto',
      name: 'DTO owner',
      email: 'dto-owner@example.test',
    });
    await db.insert(schema.members).values({
      id: 'member-dto',
      orgId: 'org-dto',
      userId: 'user-dto',
      role: 'owner',
    });
    await db.insert(schema.agents).values({
      id: 'parent-agent-dto',
      orgId: 'org-dto',
      name: 'Parent DTO',
      handle: 'parent_dto',
      instructions: 'DTO',
      brain: 'claude_code',
    });
    await db.insert(schema.tasks).values({
      id: 'task-dto',
      orgId: 'org-dto',
      title: 'Task title',
      criteria: [{ id: 'criterion-dto', text: 'Deliver the message' }],
      assigneeKind: 'agent',
      assigneeAgentId: 'agent-dto',
      verifierAgentId: 'agent-dto',
      createdByMemberId: 'member-dto',
      status: 'in_progress',
    });
    await db.insert(schema.messages).values([
      {
        id: 'message-root-dto',
        orgId: 'org-dto',
        channelId: 'channel-dto',
        authorKind: 'system',
        body: 'Root',
        hop: 0,
      },
      {
        id: 'message-child-dto',
        orgId: 'org-dto',
        channelId: 'channel-dto',
        authorKind: 'system',
        body: 'Child',
        hop: 1,
        rootMessageId: 'message-root-dto',
      },
      {
        id: 'message-sent-by-task-dto',
        orgId: 'org-dto',
        channelId: 'channel-dto',
        authorKind: 'system',
        body: 'Task message',
        hop: 0,
        sentByTaskId: 'task-dto',
      },
      {
        id: 'message-member-dto',
        orgId: 'org-dto',
        channelId: 'channel-dto',
        authorKind: 'member',
        authorMemberId: 'member-dto',
        body: 'Member message',
        hop: 0,
      },
    ]);
    await db.insert(schema.agentRuns).values({
      id: 'parent-run-dto',
      orgId: 'org-dto',
      agentId: 'parent-agent-dto',
      channelId: 'channel-dto',
      triggerMessageId: 'message-root-dto',
      status: 'done',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.agentRuns).values({
      id: 'run-dto',
      orgId: 'org-dto',
      agentId: 'agent-dto',
      channelId: 'channel-dto',
      triggerMessageId: 'message-child-dto',
      status: 'queued',
      hop: 1,
      transcript: { version: 1, turns: [] },
      reason: 'handoff',
      parentRunId: 'parent-run-dto',
      task: 'Revise o resumo',
    });

    expect(await loadMessage(db, 'message-root-dto')).toMatchObject({
      rootMessageId: null,
      taskId: null,
    });
    expect(await loadMessage(db, 'message-child-dto')).toMatchObject({
      rootMessageId: 'message-root-dto',
      taskId: null,
    });
    expect(await loadMessage(db, 'message-sent-by-task-dto')).toMatchObject({
      sentByTask: { id: 'task-dto', title: 'Task title' },
    });
    expect(await loadRun(db, 'run-dto')).toMatchObject({
      reason: 'handoff',
      parentRunId: 'parent-run-dto',
      task: 'Revise o resumo',
      startedByMemberId: null,
    });

    await db.insert(schema.agentRuns).values({
      id: 'member-run-dto',
      orgId: 'org-dto',
      agentId: 'agent-dto',
      channelId: 'channel-dto',
      triggerMessageId: 'message-member-dto',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    expect(await loadRun(db, 'member-run-dto')).toMatchObject({
      startedByMemberId: 'member-dto',
    });

    await db.insert(schema.agentRuns).values({
      id: 'task-run-dto',
      orgId: 'org-dto',
      agentId: 'agent-dto',
      channelId: 'channel-dto',
      triggerMessageId: 'message-root-dto',
      taskId: 'task-dto',
      reason: 'task',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    expect(await loadRun(db, 'task-run-dto')).toMatchObject({
      startedByMemberId: 'member-dto',
    });
  } finally {
    await db.$client.close();
  }
});
