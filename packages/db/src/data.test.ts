import { expect, it } from 'bun:test';
import { eq } from 'drizzle-orm';
import { newId, schema, seedWorkspace } from './index';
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
      {
        id: id('channel-member'),
        orgId: id('org'),
        channelId: id('channel'),
        memberId: id('member'),
      },
      {
        id: id('channel-agent'),
        orgId: id('org'),
        channelId: id('channel'),
        agentId: id('agent'),
      },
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

async function seedRunContext(db: Awaited<ReturnType<typeof createTestDb>>) {
  await db
    .insert(schema.organizations)
    .values({ id: 'org-run', name: 'Run org', slug: 'run-org' });
  await db
    .insert(schema.channels)
    .values({ id: 'channel-run', orgId: 'org-run', name: 'run' });
  await db.insert(schema.machines).values({
    id: 'machine-run',
    orgId: 'org-run',
    name: 'run',
    tokenHash: 'b'.repeat(64),
  });
  await db.insert(schema.agents).values({
    id: 'agent-run',
    orgId: 'org-run',
    name: 'Runner',
    handle: 'runner',
    instructions: 'Run',
    brain: 'claude_code',
    machineId: 'machine-run',
  });
  await db.insert(schema.messages).values({
    id: 'message-run',
    orgId: 'org-run',
    channelId: 'channel-run',
    authorKind: 'system',
    body: 'trigger',
    hop: 0,
  });
}

it('A2: rejeita duas execuções para o mesmo gatilho e agente', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    const run = (id: string) => ({
      id,
      orgId: 'org-run',
      agentId: 'agent-run',
      channelId: 'channel-run',
      triggerMessageId: 'message-run',
      status: 'queued',
      hop: 0,
      transcript: { version: 1 as const, turns: [] },
    });
    await db.insert(schema.agentRuns).values(run('run-one'));
    await expect(
      Promise.resolve(db.insert(schema.agentRuns).values(run('run-two'))),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A3: rejeita dois passos com a mesma sequência na execução', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.agentRuns).values({
      id: 'run-steps',
      orgId: 'org-run',
      agentId: 'agent-run',
      channelId: 'channel-run',
      triggerMessageId: 'message-run',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    const step = (id: string) => ({
      id,
      orgId: 'org-run',
      runId: 'run-steps',
      seq: 1,
      kind: 'context',
      data: {},
    });
    await db.insert(schema.agentRunSteps).values(step('step-one'));
    await expect(
      Promise.resolve(db.insert(schema.agentRunSteps).values(step('step-two'))),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A4: rejeita status de execução fora do contrato', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await expect(
      Promise.resolve(
        db.insert(schema.agentRuns).values({
          id: 'run-invalid-status',
          orgId: 'org-run',
          agentId: 'agent-run',
          channelId: 'channel-run',
          triggerMessageId: 'message-run',
          status: 'waiting',
          hop: 0,
          transcript: { version: 1, turns: [] },
        }),
      ),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A5: exige exatamente um membro ou agente no canal', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.user).values({
      id: 'user-channel',
      name: 'Member',
      email: 'member@example.test',
    });
    await db.insert(schema.members).values({
      id: 'member-channel',
      orgId: 'org-run',
      userId: 'user-channel',
      role: 'member',
    });
    await expect(
      Promise.resolve(
        db.insert(schema.channelMembers).values({
          id: 'both-channel',
          orgId: 'org-run',
          channelId: 'channel-run',
          memberId: 'member-channel',
          agentId: 'agent-run',
        }),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.channelMembers).values({
          id: 'neither-channel',
          orgId: 'org-run',
          channelId: 'channel-run',
        }),
      ),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A6: valida o autor condicional e rejeita corpo só com espaços', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.user).values({
      id: 'user-author',
      name: 'Member',
      email: 'author@example.test',
    });
    await db.insert(schema.members).values({
      id: 'member-author',
      orgId: 'org-run',
      userId: 'user-author',
      role: 'member',
    });
    await expect(
      Promise.resolve(
        db.insert(schema.messages).values({
          id: 'agent-author-missing',
          orgId: 'org-run',
          channelId: 'channel-run',
          authorKind: 'agent',
          body: 'reply',
          hop: 1,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.messages).values({
          id: 'member-with-agent-author',
          orgId: 'org-run',
          channelId: 'channel-run',
          authorKind: 'member',
          authorMemberId: 'member-author',
          authorAgentId: 'agent-run',
          body: 'reply',
          hop: 0,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.messages).values({
          id: 'whitespace-message',
          orgId: 'org-run',
          channelId: 'channel-run',
          authorKind: 'system',
          body: '   ',
          hop: 0,
        }),
      ),
    ).rejects.toThrow();
    await db.insert(schema.messages).values({
      id: 'system-message',
      orgId: 'org-run',
      channelId: 'channel-run',
      authorKind: 'system',
      body: 'system notice',
      hop: 0,
    });
    expect(
      await db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.id, 'system-message')),
    ).toHaveLength(1);
  } finally {
    await db.$client.close();
  }
});

it('A6b: torna token hash e client id únicos nos respectivos escopos', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await expect(
      Promise.resolve(
        db.insert(schema.machines).values({
          id: 'machine-duplicate-token',
          orgId: 'org-run',
          name: 'duplicate',
          tokenHash: 'b'.repeat(64),
        }),
      ),
    ).rejects.toThrow();
    const message = (id: string, clientId: string | null) => ({
      id,
      orgId: 'org-run',
      channelId: 'channel-run',
      authorKind: 'system',
      body: 'system notice',
      hop: 0,
      clientId,
    });
    await db.insert(schema.messages).values(message('client-one', 'browser-1'));
    await expect(
      Promise.resolve(
        db.insert(schema.messages).values(message('client-two', 'browser-1')),
      ),
    ).rejects.toThrow();
    await db
      .insert(schema.messages)
      .values([
        message('client-null-one', null),
        message('client-null-two', null),
      ]);
    expect(await db.select().from(schema.messages)).toHaveLength(4);
  } finally {
    await db.$client.close();
  }
});

it('A7: restringe formato e unicidade de handle e nome de canal', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    const agent = (id: string, handle: string) => ({
      id,
      orgId: 'org-run',
      name: 'Agent',
      handle,
      instructions: 'Help',
      brain: 'claude_code',
    });
    await expect(
      Promise.resolve(
        db.insert(schema.agents).values(agent('bad-upper', 'Runner')),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.agents).values(agent('bad-space', 'run ner')),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.agents).values(agent('duplicate-handle', 'runner')),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.channels).values({
          id: 'bad-channel-name',
          orgId: 'org-run',
          name: 'Bad Name',
        }),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.channels).values({
          id: 'duplicate-channel',
          orgId: 'org-run',
          name: 'run',
        }),
      ),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A5: as tabelas do passo têm org_id obrigatório no catálogo', async () => {
  const db = await createTestDb();
  try {
    const result = await db.$client.query<{ table_name: string }>(`
      select table_name
      from information_schema.columns
      where table_schema = 'public' and column_name = 'org_id' and is_nullable = 'NO'
    `);
    const tenantTables = new Set(result.rows.map((row) => row.table_name));
    for (const tableName of [
      'members',
      'channels',
      'channel_members',
      'agents',
      'machines',
      'messages',
      'agent_runs',
      'agent_run_steps',
      'approvals',
      'agent_questions',
      'usage_records',
    ]) {
      expect(tenantTables.has(tableName)).toBe(true);
    }
  } finally {
    await db.$client.close();
  }
});

it('A9: gera UUID v7 únicos e ordenáveis em sequência', () => {
  const first = newId();
  const second = newId();
  expect(first).not.toBe(second);
  expect(first).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(second > first).toBe(true);
});

it('A10: seedWorkspace é idempotente para um usuário existente', async () => {
  const db = await createTestDb();
  try {
    await db.insert(schema.user).values({
      id: 'seed-owner-user',
      name: 'Owner',
      email: 'owner@seed.test',
    });
    const input = {
      ownerUserId: 'seed-owner-user',
      runnerTokenHash: 'c'.repeat(64),
    };
    const first = await seedWorkspace(db, input);
    const second = await seedWorkspace(db, input);
    expect(second).toEqual(first);
    expect(await db.select().from(schema.organizations)).toHaveLength(1);
    expect(await db.select().from(schema.members)).toHaveLength(1);
    expect(await db.select().from(schema.channels)).toHaveLength(1);
    expect(await db.select().from(schema.machines)).toHaveLength(1);
    expect(await db.select().from(schema.agents)).toHaveLength(1);
    expect(await db.select().from(schema.channelMembers)).toHaveLength(2);
  } finally {
    await db.$client.close();
  }
});

it('A1: aceita estados de espera e inicia turn_seq em zero', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    for (const status of ['waiting_approval', 'waiting_input']) {
      const messageId = `message-${status}`;
      await db.insert(schema.messages).values({
        id: messageId,
        orgId: 'org-run',
        channelId: 'channel-run',
        authorKind: 'system',
        body: 'trigger',
        hop: 0,
      });
      await db.insert(schema.agentRuns).values({
        id: `run-${status}`,
        orgId: 'org-run',
        agentId: 'agent-run',
        channelId: 'channel-run',
        triggerMessageId: messageId,
        status,
        hop: 0,
        transcript: { version: 1, turns: [] },
      });
    }
    const runs = await db.select().from(schema.agentRuns);
    expect(runs.map((run) => run.turnSeq)).toEqual([0, 0]);
  } finally {
    await db.$client.close();
  }
});

it('A2: aceita novos tipos de passo e rejeita tipos desconhecidos', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.agentRuns).values({
      id: 'run-step-kinds',
      orgId: 'org-run',
      agentId: 'agent-run',
      channelId: 'channel-run',
      triggerMessageId: 'message-run',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    for (const [seq, kind] of [
      'tool_call',
      'tool_result',
      'approval',
      'question',
    ].entries()) {
      await db.insert(schema.agentRunSteps).values({
        id: `step-${kind}`,
        orgId: 'org-run',
        runId: 'run-step-kinds',
        seq: seq + 1,
        kind,
        data: {},
      });
    }
    await expect(
      Promise.resolve(
        db.insert(schema.agentRunSteps).values({
          id: 'step-unknown',
          orgId: 'org-run',
          runId: 'run-step-kinds',
          seq: 5,
          kind: 'unknown',
          data: {},
        }),
      ),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A3: aceita approvals válidas e rejeita status ou execução inválidos', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.agentRuns).values({
      id: 'run-approval',
      orgId: 'org-run',
      agentId: 'agent-run',
      channelId: 'channel-run',
      triggerMessageId: 'message-run',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.approvals).values({
      id: 'approval-valid',
      orgId: 'org-run',
      runId: 'run-approval',
      agentId: 'agent-run',
      channelId: 'channel-run',
      toolName: 'Write',
      input: { file_path: 'notes.md' },
      actionHash: 'hash',
      title: 'Write notes',
      detail: 'Create notes.md',
      expiresAt: new Date('2026-11-18T00:00:00Z'),
    });
    const [approval] = await db.select().from(schema.approvals);
    expect(approval?.deliveredAt).toBeNull();
    expect(approval?.executedAt).toBeNull();
    await expect(
      Promise.resolve(
        db.insert(schema.approvals).values({
          id: 'approval-invalid-status',
          orgId: 'org-run',
          runId: 'run-approval',
          agentId: 'agent-run',
          channelId: 'channel-run',
          toolName: 'Write',
          input: {},
          actionHash: 'hash-2',
          title: 'Write notes',
          detail: 'Create notes.md',
          status: 'waiting',
          expiresAt: new Date('2026-11-18T00:00:00Z'),
        }),
      ),
    ).rejects.toThrow();
    await expect(
      Promise.resolve(
        db.insert(schema.approvals).values({
          id: 'approval-missing-run',
          orgId: 'org-run',
          runId: 'missing-run',
          agentId: 'agent-run',
          channelId: 'channel-run',
          toolName: 'Write',
          input: {},
          actionHash: 'hash-3',
          title: 'Write notes',
          detail: 'Create notes.md',
          expiresAt: new Date('2026-11-18T00:00:00Z'),
        }),
      ),
    ).rejects.toThrow();
  } finally {
    await db.$client.close();
  }
});

it('A4: aplica padrão de opções e limites de tamanho às perguntas', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    await db.insert(schema.user).values({
      id: 'question-user',
      name: 'Question owner',
      email: 'question@example.test',
    });
    await db.insert(schema.members).values({
      id: 'question-member',
      orgId: 'org-run',
      userId: 'question-user',
      role: 'member',
    });
    await db.insert(schema.agentRuns).values({
      id: 'run-question',
      orgId: 'org-run',
      agentId: 'agent-run',
      channelId: 'channel-run',
      triggerMessageId: 'message-run',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await db.insert(schema.agentQuestions).values({
      id: 'question-valid',
      orgId: 'org-run',
      runId: 'run-question',
      agentId: 'agent-run',
      channelId: 'channel-run',
      askedMemberId: 'question-member',
      question: 'Qual opção prefere?',
    });
    const [question] = await db.select().from(schema.agentQuestions);
    expect(question?.options).toEqual([]);
    const invalidQuestions: [string, string][] = [
      ['question-empty', ''],
      ['question-too-long', 'q'.repeat(4001)],
    ];
    for (const [id, questionText] of invalidQuestions) {
      await expect(
        Promise.resolve(
          db.insert(schema.agentQuestions).values({
            id,
            orgId: 'org-run',
            runId: 'run-question',
            agentId: 'agent-run',
            channelId: 'channel-run',
            askedMemberId: 'question-member',
            question: questionText,
          }),
        ),
      ).rejects.toThrow();
    }
  } finally {
    await db.$client.close();
  }
});
