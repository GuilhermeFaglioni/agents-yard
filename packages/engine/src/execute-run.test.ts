import { describe, expect, it } from 'bun:test';
import { newId, schema } from '@agents-yard/db';
import { createTestDb } from '@agents-yard/db/testing';
import { and, eq, inArray } from 'drizzle-orm';
import {
  claimsSandboxBlock,
  formatStepSummary,
  SANDBOX_NUDGE,
  WORK_RULES,
} from './execute-run';
import { createToolGateway } from './gateway/gateway';
import {
  type BrainTurn,
  createEngine,
  MemoryJobQueue,
  type TurnCtx,
} from './index';
import { createEngineFixture } from './test-utils';

it('R1: tool summaries hide machine-specific absolute paths', () => {
  expect(
    formatStepSummary({
      kind: 'tool_call',
      name: 'Read',
      input: {
        file_path: '/h/.agents-yard-runner/agents/yardie-abcd1234/docs/spec.md',
      },
    }),
  ).toBe('Read docs/spec.md');
  expect(
    formatStepSummary({
      kind: 'tool_call',
      name: 'Read',
      input: { file_path: '/Users/private/secrets.txt' },
    }),
  ).toBe('Read secrets.txt');
});

it('passo 9 03: persisted rules are injected as literal system prompt data', async () => {
  const f = await createEngineFixture();
  try {
    const text = 'Keep exported APIs stable.';
    await f.db.insert(schema.agentRules).values({
      id: newId(),
      orgId: f.orgId,
      agentId: f.yardieId,
      text,
      authorMemberId: f.memberId,
      source: 'human_message',
    });
    let prompt = '';
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompt = turn.systemPrompt;
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const runId = await insertRun(f, 'Please review this', new Date());
    await engine.executeRun(runId);
    expect(prompt).toContain('Regras que você deve seguir');
    expect(prompt).toContain(JSON.stringify(text));
  } finally {
    await f.close();
  }
});

it('A5: o prompt lista só os objetivos ativos do agente e omite o bloco sem eles', async () => {
  const f = await createEngineFixture();
  try {
    const prompts: string[] = [];
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompts.push(turn.systemPrompt);
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    await engine.executeRun(await insertRun(f, 'Oi', new Date()));
    expect(prompts[0]).not.toContain('Objetivos ativos');

    await f.db.insert(schema.agentGoals).values([
      {
        id: newId(),
        orgId: f.orgId,
        agentId: f.yardieId,
        text: 'Publicar o relatório',
        status: 'active',
      },
      {
        id: newId(),
        orgId: f.orgId,
        agentId: f.yardieId,
        text: 'Meta antiga',
        status: 'done',
      },
    ]);
    await engine.executeRun(await insertRun(f, 'Oi de novo', new Date()));
    expect(prompts[1]).toContain('Objetivos ativos');
    expect(prompts[1]).toContain(JSON.stringify('Publicar o relatório'));
    expect(prompts[1]).not.toContain('Meta antiga');
  } finally {
    await f.close();
  }
});

it('passo 9 03: server bounds total eligible skill bytes for each turn', async () => {
  const f = await createEngineFixture();
  try {
    const turns: BrainTurn[] = [];
    for (let index = 0; index < 5; index++) {
      const id = `large-skill-${index}`;
      await f.db.insert(schema.skills).values({
        id,
        orgId: f.orgId,
        name: id,
        whenToUse: 'Large skill fixture',
        instructionsMarkdown: 'i'.repeat(1024),
        scope: 'workspace',
      });
      await f.db.insert(schema.skillFiles).values({
        id: newId(),
        skillId: id,
        name: 'payload.txt',
        content: Buffer.alloc(250 * 1024, 65),
      });
    }
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          turns.push(turn);
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    await engine.executeRun(await insertRun(f, 'Review this', new Date()));
    const files = turns[0]?.skills?.flatMap(({ files }) => files) ?? [];
    const totalBytes = files.reduce(
      (total, file) => total + Buffer.byteLength(file.content, 'utf8'),
      0,
    );
    expect(totalBytes).toBeLessThanOrEqual(1024 * 1024);
  } finally {
    await f.close();
  }
});

it('passo 9 re-review: explicitly linked skills get budget priority and omissions are reported', async () => {
  const f = await createEngineFixture();
  try {
    const turns: BrainTurn[] = [];
    for (const [id, name] of [
      ['00000000-workspace-a', 'workspace-a'],
      ['00000000-workspace-b', 'workspace-b'],
      ['00000000-workspace-c', 'workspace-c'],
      ['00000000-workspace-d', 'workspace-d'],
      ['zzzzzzzz-linked', 'linked-review'],
    ] as const) {
      await f.db.insert(schema.skills).values({
        id,
        orgId: f.orgId,
        name,
        whenToUse: 'Large skill fixture',
        instructionsMarkdown: 'i'.repeat(1024),
        scope: name === 'linked-review' ? 'agents' : 'workspace',
      });
      await f.db.insert(schema.skillFiles).values({
        id: newId(),
        skillId: id,
        name: 'payload.txt',
        content: Buffer.alloc(250 * 1024, 65),
      });
    }
    await f.db
      .insert(schema.skillAgents)
      .values({ skillId: 'zzzzzzzz-linked', agentId: f.yardieId });
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          turns.push(turn);
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const runId = await insertRun(f, 'Review this', new Date());
    await engine.executeRun(runId);

    expect(turns[0]?.skills?.map(({ id }) => id)).toContain('zzzzzzzz-linked');
    expect(turns[0]?.systemPrompt).toContain(
      'Skills não incluídas neste turno',
    );
    expect(turns[0]?.systemPrompt).toContain('workspace-d');
    const context = (
      await f.db
        .select()
        .from(schema.agentRunSteps)
        .where(eq(schema.agentRunSteps.runId, runId))
    ).find(({ kind }) => kind === 'context');
    expect(context?.data).toMatchObject({
      omittedSkills: [{ name: 'workspace-d' }],
    });
  } finally {
    await f.close();
  }
});

it('passo 9 re-review: a legacy serialized SKILL.md over 64 KiB is omitted with a reason', async () => {
  const f = await createEngineFixture();
  try {
    const turns: BrainTurn[] = [];
    const name = 'legacy-skill';
    await f.db.insert(schema.skills).values({
      id: 'legacy-large-skill',
      orgId: f.orgId,
      name,
      whenToUse: 'd'.repeat(256),
      instructionsMarkdown: 'i'.repeat(65_400),
      scope: 'workspace',
    });
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          turns.push(turn);
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const runId = await insertRun(f, 'Review this', new Date());
    await engine.executeRun(runId);

    expect(turns[0]?.skills ?? []).toEqual([]);
    expect(turns[0]?.systemPrompt).toContain('legacy-skill');
    expect(turns[0]?.systemPrompt).toContain('64 KiB');
    const context = (
      await f.db
        .select()
        .from(schema.agentRunSteps)
        .where(eq(schema.agentRunSteps.runId, runId))
    ).find(({ kind }) => kind === 'context');
    expect(context?.data).toMatchObject({
      omittedSkills: [{ name, reason: 'SKILL.md exceeds 64 KiB' }],
    });
  } finally {
    await f.close();
  }
});

it('03-A3: turns carry eligible skill data out of the prompt and record one successful SKILL.md read', async () => {
  const f = await createEngineFixture();
  try {
    const cliToolId = newId();
    await f.db.insert(schema.cliTools).values({
      id: cliToolId,
      orgId: f.orgId,
      name: 'GitHub CLI',
      command: 'gh',
      description: 'CLI confiável para GitHub',
      envCiphertext: '',
      trusted: true,
    });
    await f.db.insert(schema.agentCliTools).values({
      agentId: f.yardieId,
      cliToolId,
    });
    const skillId = newId();
    await f.db.insert(schema.skills).values({
      id: skillId,
      orgId: f.orgId,
      name: 'Review',
      whenToUse: 'When reviewing',
      instructionsMarkdown: 'SECRET INSTRUCTIONS',
      scope: 'workspace',
    });
    await f.db.insert(schema.skillFiles).values({
      id: newId(),
      skillId,
      name: 'guide.txt',
      content: Buffer.from('secret bytes'),
    });
    let actualTurn: BrainTurn | undefined;
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          actualTurn = turn;
          yield {
            type: 'tool_call',
            toolUseId: 'read-1',
            name: 'Read',
            input: { file_path: `.claude/skills/${skillId}/SKILL.md` },
            origin: 'cli',
          };
          yield {
            type: 'tool_result',
            toolUseId: 'read-1',
            ok: true,
            output: 'SECRET INSTRUCTIONS',
          };
          yield {
            type: 'tool_call',
            toolUseId: 'read-2',
            name: 'Read',
            input: { file_path: `.claude/skills/${skillId}/SKILL.md` },
            origin: 'cli',
          };
          yield {
            type: 'tool_result',
            toolUseId: 'read-2',
            ok: true,
            output: 'SECRET INSTRUCTIONS',
          };
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: {
        publish: (event) => {
          f.events.push(event);
        },
      },
    });
    const runId = await insertRun(f, 'Review this', new Date());
    await engine.executeRun(runId);
    expect(actualTurn?.skills).toEqual([
      {
        id: skillId,
        name: 'Review',
        whenToUse: 'When reviewing',
        files: [
          {
            path: 'SKILL.md',
            content:
              '---\nname: "Review"\ndescription: "When reviewing"\n---\n\nSECRET INSTRUCTIONS',
          },
          {
            path: 'guide.txt',
            content: 'secret bytes',
          },
        ],
      },
    ]);
    expect(actualTurn?.systemPrompt).toContain('Review: When reviewing');
    expect(actualTurn?.systemPrompt).toContain(
      'CLI confiável usa uma tabela fechada',
    );
    expect(actualTurn?.systemPrompt).toContain(
      `.claude/skills/${skillId}/SKILL.md`,
    );
    expect(actualTurn?.systemPrompt).not.toContain('SECRET INSTRUCTIONS');
    expect(
      await f.db
        .select()
        .from(schema.agentRunSteps)
        .where(eq(schema.agentRunSteps.kind, 'skill_used')),
    ).toMatchObject([{ runId, data: { skillId, name: 'Review' } }]);
    expect(
      JSON.stringify(await f.db.select().from(schema.agentRunSteps)),
    ).not.toContain('SECRET INSTRUCTIONS');
  } finally {
    await f.close();
  }
});

it('lists eligible skills in the system prompt, hints requested skills, and excludes outsiders and verify', async () => {
  const turns: BrainTurn[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(turn);
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const noTeamAgentId = newId();
    const [yardie] = await f.db
      .select({ machineId: schema.agents.machineId })
      .from(schema.agents)
      .where(eq(schema.agents.id, f.yardieId));
    if (!yardie) throw new Error('Yardie fixture is missing');
    await f.db.insert(schema.agents).values({
      id: noTeamAgentId,
      orgId: f.orgId,
      name: 'Sem time',
      handle: 'sem_time',
      instructions: '',
      brain: 'claude_code',
      machineId: yardie.machineId,
    });
    const team = await f.engine.createTeam(f.orgId, {
      name: 'Time Dev',
      leaderAgentId: f.outsiderAgentId,
    });
    await f.engine.addTeamMember(f.orgId, team.id, f.yardieId);
    const skillId = newId();
    await f.db.insert(schema.skills).values({
      id: skillId,
      orgId: f.orgId,
      name: 'como-responder-perguntas',
      whenToUse: 'Responder perguntas',
      instructionsMarkdown: 'Use this skill',
      scope: 'teams',
    });
    await f.db.insert(schema.skillTeams).values({ skillId, teamId: team.id });
    const dm = await insertRun(
      f,
      'Usando /como-responder-perguntas responda novamente',
      new Date(),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'dm' })
      .where(eq(schema.agentRuns.id, dm));
    await f.engine.executeRun(dm);
    expect(turns[0]?.skills?.map(({ id }) => id)).toContain(skillId);
    expect(turns[0]?.systemPrompt).toContain(
      `- como-responder-perguntas: Responder perguntas (.claude/skills/${skillId}/SKILL.md)`,
    );
    expect(turns[0]?.systemPrompt).toContain(
      'use Read para ler SKILL.md quando relevante',
    );
    expect(turns[0]?.prompt).toContain(
      'O usuário pediu a skill /como-responder-perguntas',
    );
    expect(turns[0]?.prompt).toContain(
      'Leia .claude/skills/' + skillId + '/SKILL.md com Read primeiro',
    );

    const outsider = await insertRun(
      f,
      'Usando /como-responder-perguntas responda novamente',
      new Date(),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ agentId: noTeamAgentId, reason: 'dm' })
      .where(eq(schema.agentRuns.id, outsider));
    await f.engine.executeRun(outsider);
    expect(turns[1]?.skills?.map(({ id }) => id)).not.toContain(skillId);
    expect(turns[1]?.prompt).not.toContain(
      'está indisponível para este agente',
    );

    const verify = await insertRun(
      f,
      'Usando /como-responder-perguntas responda novamente',
      new Date(),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'verify' })
      .where(eq(schema.agentRuns.id, verify));
    await f.engine.executeRun(verify);
    expect(turns[2]?.skills ?? []).toEqual([]);
    expect(turns[2]?.prompt).not.toContain(
      'está indisponível para este agente',
    );
  } finally {
    await f.close();
  }
});

function requireRow<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a database row');
  return value;
}

function requireTurnCtx(turn: BrainTurn): TurnCtx {
  if (!turn.turnCtx) throw new Error('Engine turn did not include turnCtx');
  return turn.turnCtx;
}

async function insertRun(
  f: Awaited<ReturnType<typeof createEngineFixture>>,
  body: string,
  createdAt: Date,
) {
  const triggerMessageId = newId();
  const runId = newId();
  await f.db.insert(schema.messages).values({
    id: triggerMessageId,
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body,
    hop: 0,
    createdAt,
  });
  await f.db.insert(schema.agentRuns).values({
    id: runId,
    orgId: f.orgId,
    agentId: f.yardieId,
    channelId: f.channelId,
    triggerMessageId,
    status: 'queued',
    hop: 0,
    turnSeq: 1,
    createdAt,
    transcript: { version: 1, turns: [] },
  });
  return runId;
}

async function insertChannelMessage(
  f: Awaited<ReturnType<typeof createEngineFixture>>,
  body: string,
  createdAt: Date,
) {
  await f.db.insert(schema.messages).values({
    id: newId(),
    orgId: f.orgId,
    channelId: f.channelId,
    authorKind: 'member',
    authorMemberId: f.memberId,
    body,
    hop: 0,
    createdAt,
  });
}

async function insertTwoLevelDelegation(
  f: Awaited<ReturnType<typeof createEngineFixture>>,
  parentRunId: string,
  triggerMessageId: string,
  childStatus: 'queued' | 'running' | 'waiting_input' = 'queued',
  grandchildStatus: 'queued' | 'running' | 'waiting_input' = 'queued',
) {
  const childAgentId = newId();
  const grandchildAgentId = newId();
  await f.db.insert(schema.agents).values([
    {
      id: childAgentId,
      orgId: f.orgId,
      name: 'Filha',
      handle: 'filha',
      instructions: '',
      brain: 'claude_code',
    },
    {
      id: grandchildAgentId,
      orgId: f.orgId,
      name: 'Neta',
      handle: 'neta',
      instructions: '',
      brain: 'claude_code',
    },
  ]);
  const childId = newId();
  const grandchildId = newId();
  await f.db.insert(schema.agentRuns).values([
    {
      id: childId,
      orgId: f.orgId,
      agentId: childAgentId,
      channelId: f.channelId,
      triggerMessageId,
      status: childStatus,
      turnSeq: 1,
      hop: 1,
      reason: 'handoff',
      parentRunId,
      task: 'Trate a primeira etapa.',
      transcript: { version: 1, turns: [] },
    },
    {
      id: grandchildId,
      orgId: f.orgId,
      agentId: grandchildAgentId,
      channelId: f.channelId,
      triggerMessageId,
      status: grandchildStatus,
      turnSeq: 1,
      hop: 2,
      reason: 'handoff',
      parentRunId: childId,
      task: 'Trate a segunda etapa.',
      transcript: { version: 1, turns: [] },
    },
  ]);
  return { childId, grandchildId };
}

it('A6: execução bem-sucedida grava resposta, passos e atualizações', async () => {
  const db = await createTestDb();
  try {
    const orgId = newId(),
      userId = newId(),
      memberId = newId(),
      channelId = newId();
    const agentId = newId(),
      messageId = newId(),
      runId = newId();
    await db
      .insert(schema.user)
      .values({ id: userId, name: 'Owner', email: 'owner6@test' });
    await db
      .insert(schema.organizations)
      .values({ id: orgId, name: 'Yard', slug: 'yard6' });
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
      instructions: 'Ajude.',
      brain: 'claude_code',
      effort: 'low',
    });
    await db.insert(schema.channelMembers).values([
      { id: newId(), orgId, channelId, memberId },
      { id: newId(), orgId, channelId, agentId },
    ]);
    await db.insert(schema.messages).values({
      id: messageId,
      orgId,
      channelId,
      authorKind: 'member',
      authorMemberId: memberId,
      body: '@yardie',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: runId,
      orgId,
      agentId,
      channelId,
      triggerMessageId: messageId,
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    const output = [
      { type: 'session', sessionId: 's1' },
      { type: 'text_delta', text: 'olá' },
      {
        type: 'usage',
        source: 'plan',
        model: 'm',
        inputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0,
        partial: false,
      },
      { type: 'done', text: 'olá', sessionId: 's1' },
    ] as const;
    const events: string[] = [];
    const efforts: Array<BrainTurn['agent']['effort']> = [];
    const engine = createEngine({
      db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          efforts.push(turn.agent.effort);
          yield* output;
        },
      }),
      events: {
        publish(ev) {
          events.push(ev.type);
        },
      },
    });
    await engine.executeRun(runId);
    expect(efforts).toEqual(['low']);
    expect((await engine.loadRun(runId)).status).toBe('done');
    const runRow = (await db.select().from(schema.agentRuns)).find(
      (r) => r.id === runId,
    );
    expect(runRow?.brainSessionId).toBe('s1');
    const reply = (await db.select().from(schema.messages)).find(
      (message) => message.authorKind === 'agent',
    );
    expect(reply).toMatchObject({ body: 'olá', hop: 1, runId });
    expect(
      (await db.select().from(schema.agentRunSteps)).map((s) => s.kind),
    ).toEqual(['context', 'model_call', 'message']);
    const modelCall = (await db.select().from(schema.agentRunSteps)).find(
      (step) => step.kind === 'model_call',
    );
    expect(modelCall?.data).toMatchObject({
      source: 'plan',
      inputTokens: 1,
      outputTokens: 2,
    });
    expect(await db.select().from(schema.usageRecords)).toHaveLength(1);
    expect(events).toEqual([
      'run.updated',
      'run.delta',
      'message.created',
      'run.updated',
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A1: menção no texto do chefe não inicia uma execução de agente', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield { type: 'done', text: 'Pode revisar, @revisor?', sessionId: null };
    },
  }));
  try {
    const reviewerId = newId();
    await f.db.insert(schema.agents).values({
      id: reviewerId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      description: 'Revisa código',
      instructions: 'Revise.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: reviewerId,
    });
    const runId = await insertRun(f, 'Revise o PR', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'chief' })
      .where(eq(schema.agentRuns.id, runId));
    const [parentRun] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));

    await f.engine.executeRun(runId);

    const [reply] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.authorKind, 'agent'));
    expect(reply).toMatchObject({
      body: 'Pode revisar, @revisor?',
      rootMessageId: parentRun?.triggerMessageId,
      hop: 1,
    });
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
    expect(prompts[0]).toContain(
      '@menção no seu texto não chama ninguém. Se a pessoa pedir para você acionar outro agente ("pede pro X", "pergunta ao X"), use `delegate` em vez de responder você mesmo.',
    );
  } finally {
    await f.close();
  }
});

it('A1: menções em respostas de agentes não criam repasses', async () => {
  const f = await createEngineFixture((agent) => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'done',
        text: agent.handle === 'yardie' ? '@revisor' : '@yardie',
        sessionId: null,
      };
    },
  }));
  try {
    const reviewerId = newId();
    await f.db.insert(schema.agents).values({
      id: reviewerId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: 'Revise.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: reviewerId,
    });
    const rootId = newId();
    await f.db.insert(schema.messages).values({
      id: rootId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: 'Faça a revisão',
      hop: 0,
    });
    const firstRunId = newId();
    await f.db.insert(schema.agentRuns).values({
      id: firstRunId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: rootId,
      status: 'queued',
      hop: 0,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });

    await f.engine.executeRun(firstRunId);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
    expect(
      (await f.db.select().from(schema.messages))
        .filter((message) => message.authorKind === 'agent')
        .map((message) => message.rootMessageId),
    ).toEqual([rootId]);
  } finally {
    await f.close();
  }
});

it('A1: menção no limite de hop também não cria repasse nem aviso', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '@revisor @revisor', sessionId: null };
    },
  }));
  try {
    const reviewerId = newId();
    await f.db.insert(schema.agents).values({
      id: reviewerId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: 'Revise.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: reviewerId,
    });
    const rootId = newId();
    const triggerId = newId();
    const runId = newId();
    await f.db.insert(schema.messages).values([
      {
        id: rootId,
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'member',
        authorMemberId: f.memberId,
        body: 'Continue',
        hop: 0,
      },
      {
        id: triggerId,
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'agent',
        authorAgentId: f.yardieId,
        body: 'Passo anterior',
        hop: 3,
        rootMessageId: rootId,
      },
    ]);
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: triggerId,
      status: 'queued',
      hop: 3,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });

    await f.engine.executeRun(runId);

    expect(
      await f.db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.reason, 'handoff')),
    ).toHaveLength(0);
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'system',
      ),
    ).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A1: conclusões concorrentes com @menção não iniciam repasses', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '@revisor', sessionId: null };
    },
  }));
  try {
    const secondAgentId = newId();
    const reviewerId = newId();
    const agentIds = [f.yardieId, secondAgentId, reviewerId];
    const agents = [
      {
        id: secondAgentId,
        orgId: f.orgId,
        name: 'Segundo',
        handle: 'segundo',
        instructions: '',
        brain: 'claude_code',
      },
      {
        id: reviewerId,
        orgId: f.orgId,
        name: 'Revisor',
        handle: 'revisor',
        instructions: '',
        brain: 'claude_code',
      },
    ];
    await f.db.insert(schema.agents).values(agents);
    await f.db.insert(schema.channelMembers).values(
      agents.map((agent) => ({
        id: newId(),
        orgId: f.orgId,
        channelId: f.channelId,
        agentId: agent.id,
      })),
    );
    const rootId = newId();
    await f.db.insert(schema.messages).values({
      id: rootId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: 'Trabalhem em paralelo',
      hop: 0,
    });
    const runIds: string[] = [];
    for (const [index, agentId] of agentIds.slice(0, 2).entries()) {
      const triggerId = newId();
      const runId = newId();
      await f.db.insert(schema.messages).values({
        id: triggerId,
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'agent',
        authorAgentId: agentId,
        body: `Passo paralelo ${index}`,
        hop: 0,
        rootMessageId: rootId,
      });
      await f.db.insert(schema.agentRuns).values({
        id: runId,
        orgId: f.orgId,
        agentId,
        channelId: f.channelId,
        triggerMessageId: triggerId,
        status: 'queued',
        hop: 0,
        turnSeq: 1,
        transcript: { version: 1, turns: [] },
      });
      runIds.push(runId);
    }

    await Promise.all(runIds.map((runId) => f.engine.executeRun(runId)));

    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(2);
    expect(f.queue.jobs.filter((job) => job.priority === 1)).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A3: a mãe espera todas as filhas e retoma uma vez com os dois resultados', async () => {
  const f = await createEngineFixture();
  try {
    const targets = [
      {
        id: newId(),
        name: 'Revisor',
        handle: 'revisor',
        task: 'Revise a proposta.',
      },
      {
        id: newId(),
        name: 'Testador',
        handle: 'testador',
        task: 'Confira os testes.',
      },
    ];
    await f.db.insert(schema.agents).values(
      targets.map(({ id, name, handle }) => ({
        id,
        orgId: f.orgId,
        name,
        handle,
        instructions: 'Ajude com a tarefa delegada.',
        brain: 'claude_code',
      })),
    );
    await f.db.insert(schema.channelMembers).values(
      targets.map(({ id }) => ({
        id: newId(),
        orgId: f.orgId,
        channelId: f.channelId,
        agentId: id,
      })),
    );
    const turns: Array<{ handle: string; prompt: string }> = [];
    let motherTurns = 0;
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: (agent) => ({
        kind: 'claude_code',
        async *run(turn) {
          turns.push({ handle: agent.handle, prompt: turn.prompt });
          if (agent.id === f.yardieId && motherTurns++ === 0) {
            const ctx = requireTurnCtx(turn);
            for (const target of targets)
              await gateway.call(ctx, {
                name: 'delegate',
                input: { agent: target.handle, task: target.task },
              });
            yield {
              type: 'done',
              text: 'Deleguei as duas tarefas; vou aguardar os resultados.',
              sessionId: 'mother-session',
            };
            return;
          }
          if (agent.id === f.yardieId) {
            yield {
              type: 'done',
              text: 'Concluído com os dois resultados.',
              sessionId: 'mother-session-2',
            };
            return;
          }
          yield {
            type: 'done',
            text: `Resultado de ${agent.handle}`,
            sessionId: null,
          };
        },
      }),
    });
    const parentId = await insertRun(f, 'Revise o PR', new Date());

    await engine.executeRun(parentId);
    expect(await engine.loadRun(parentId)).toMatchObject({
      status: 'waiting_agents',
      parentRunId: null,
    });
    const children = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.parentRunId, parentId));
    expect(children).toHaveLength(2);
    const [parentRun] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parentRun) throw new Error('Parent run missing');
    expect(children.map((child) => child.triggerMessageId)).toEqual([
      parentRun.triggerMessageId,
      parentRun.triggerMessageId,
    ]);
    expect(children.every((child) => child.hop === 1)).toBe(true);

    const first = children.find((child) => child.agentId === targets[0]?.id);
    const second = children.find((child) => child.agentId === targets[1]?.id);
    if (!first || !second) throw new Error('Expected two child runs');
    await engine.executeRun(first.id);
    const [waitingParent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    expect(waitingParent).toMatchObject({
      status: 'waiting_agents',
      turnSeq: 1,
    });
    await engine.executeRun(second.id);
    const [queuedParent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    expect(queuedParent).toMatchObject({
      status: 'queued',
      turnSeq: 2,
    });
    expect(
      f.queue.jobs.filter((job) => job.payload.runId === parentId),
    ).toMatchObject([
      {
        jobKey: `run:${parentId}:2`,
        priority: 0,
      },
    ]);

    await engine.executeRun(parentId);
    const resumedPrompt = turns.find(
      (turn, index) => turn.handle === 'yardie' && index > 0,
    )?.prompt;
    expect(resumedPrompt).toContain(
      'Resultado de @revisor (tarefa: Revise a proposta.): Resultado de revisor',
    );
    expect(resumedPrompt).toContain(
      'Resultado de @testador (tarefa: Confira os testes.): Resultado de testador',
    );
    expect(resumedPrompt).toContain(
      'As respostas dos agentes acima já aparecem no canal; não as repita.',
    );
    expect(turns.find((turn) => turn.handle === 'revisor')?.prompt).toContain(
      'Contexto recente do canal (não responda a isto):\n[Member] Revise o PR\n---\n@yardie pediu: Revise a proposta.',
    );
    expect(await engine.loadRun(parentId)).toMatchObject({ status: 'done' });
  } finally {
    await f.close();
  }
});

it('A3: filhas que terminam juntas retomam a mãe uma única vez', async () => {
  const f = await createEngineFixture();
  try {
    const parentId = await insertRun(f, 'Compare as propostas', new Date());
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_agents' })
      .where(eq(schema.agentRuns.id, parentId));
    const targetIds = [newId(), newId()];
    await f.db.insert(schema.agents).values(
      targetIds.map((id, index) => ({
        id,
        orgId: f.orgId,
        name: `Agent ${index}`,
        handle: `agent_${index}`,
        instructions: '',
        brain: 'claude_code',
      })),
    );
    await f.db.insert(schema.channelMembers).values(
      targetIds.map((agentId) => ({
        id: newId(),
        orgId: f.orgId,
        channelId: f.channelId,
        agentId,
      })),
    );
    const childRuns = targetIds.map((agentId, index) => ({
      id: newId(),
      orgId: f.orgId,
      agentId,
      channelId: f.channelId,
      triggerMessageId: parent.triggerMessageId,
      status: 'queued',
      hop: parent.hop + 1,
      turnSeq: 1,
      reason: 'handoff',
      parentRunId: parentId,
      task: `Tarefa ${index}`,
      transcript: { version: 1, turns: [] },
    }));
    await f.db.insert(schema.agentRuns).values(childRuns);
    const childIds = childRuns.map((child) => child.id);
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          yield {
            type: 'done',
            text: `Resultado ${turn.agent.handle}`,
            sessionId: null,
          };
        },
      }),
    });

    await Promise.all(childIds.map((id) => engine.executeRun(id)));
    const [resumed] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    expect(resumed).toMatchObject({ status: 'queued', turnSeq: 2 });
    expect(
      f.queue.jobs.filter((job) => job.payload.runId === parentId),
    ).toEqual([
      {
        name: 'agent_run.execute',
        payload: { runId: parentId },
        jobKey: `run:${parentId}:2`,
        priority: 0,
      },
    ]);
  } finally {
    await f.close();
  }
});

it('A4: resultado da filha inclui falha e silêncio no prompt da mãe', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text: 'Fechei com os resultados.',
        sessionId: null,
      };
    },
  }));
  try {
    const parentId = await insertRun(f, 'Compare as opções', new Date());
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    const agents = [
      { id: newId(), handle: 'falhou', name: 'Falhou' },
      { id: newId(), handle: 'silencio', name: 'Silêncio' },
    ];
    await f.db.insert(schema.agents).values(
      agents.map((agent) => ({
        ...agent,
        orgId: f.orgId,
        instructions: '',
        brain: 'claude_code',
      })),
    );
    const childIds = [newId(), newId()];
    const [failedAgent, silentAgent] = agents;
    const [failedChildId, silentChildId] = childIds;
    if (!failedAgent || !silentAgent || !failedChildId || !silentChildId)
      throw new Error('Expected two child agents and runs');
    await f.db.insert(schema.agentRuns).values([
      {
        id: failedChildId,
        orgId: f.orgId,
        agentId: failedAgent.id,
        channelId: f.channelId,
        triggerMessageId: parent.triggerMessageId,
        status: 'failed',
        errorCode: 'timeout',
        hop: 1,
        reason: 'handoff',
        parentRunId: parentId,
        task: 'Faça a revisão',
        transcript: { version: 1, turns: [] },
      },
      {
        id: silentChildId,
        orgId: f.orgId,
        agentId: silentAgent.id,
        channelId: f.channelId,
        triggerMessageId: parent.triggerMessageId,
        status: 'done',
        hop: 1,
        reason: 'handoff',
        parentRunId: parentId,
        task: 'Resuma a conversa',
        transcript: { version: 1, turns: [] },
      },
    ]);
    await f.db.insert(schema.agentRunSteps).values({
      id: newId(),
      orgId: f.orgId,
      runId: silentChildId,
      seq: 1,
      kind: 'silent',
      data: { turnSeq: 1 },
    });
    await f.db
      .update(schema.agentRuns)
      .set({ turnSeq: 2 })
      .where(eq(schema.agentRuns.id, parentId));

    await f.engine.executeRun(parentId);

    expect(prompts[0]).toContain(
      'Resultado de @falhou (tarefa: Faça a revisão): falhou: timeout',
    );
    expect(prompts[0]).toContain(
      'Resultado de @silencio (tarefa: Resuma a conversa): ficou em silêncio',
    );
  } finally {
    await f.close();
  }
});

it('A5: cancelar a mãe cancela filhas ativas e expira seus pedidos', async () => {
  const f = await createEngineFixture();
  try {
    const parentId = await insertRun(f, 'Divida o trabalho', new Date());
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_agents' })
      .where(eq(schema.agentRuns.id, parentId));
    const childAgentId = newId();
    await f.db.insert(schema.agents).values({
      id: childAgentId,
      orgId: f.orgId,
      name: 'Filha',
      handle: 'filha',
      instructions: '',
      brain: 'claude_code',
    });
    const childId = newId();
    await f.db.insert(schema.agentRuns).values({
      id: childId,
      orgId: f.orgId,
      agentId: childAgentId,
      channelId: f.channelId,
      triggerMessageId: parent.triggerMessageId,
      status: 'queued',
      hop: 1,
      reason: 'handoff',
      parentRunId: parentId,
      task: 'Prepare a summary',
      transcript: { version: 1, turns: [] },
    });
    const questionId = newId();
    await f.db.insert(schema.agentQuestions).values({
      id: questionId,
      orgId: f.orgId,
      runId: childId,
      agentId: childAgentId,
      channelId: f.channelId,
      askedMemberId: f.memberId,
      question: 'Qual formato?',
    });
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'unused', sessionId: null };
        },
      }),
    });

    expect(await engine.cancelRun(parentId)).toBe(true);
    const [canceledParent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    const [canceledChild] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, childId));
    const [expiredQuestion] = await f.db
      .select()
      .from(schema.agentQuestions)
      .where(eq(schema.agentQuestions.id, questionId));
    expect(canceledParent?.status).toBe('canceled');
    expect(canceledChild?.status).toBe('canceled');
    expect(expiredQuestion?.status).toBe('expired');
  } finally {
    await f.close();
  }
});

it('A5: falha definitiva da mãe cancela uma cascata de duas filhas', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield {
            type: 'error',
            code: 'crashed',
            message: 'falha definitiva',
            retryable: false,
          };
        },
      }),
    });
    const parentId = await insertRun(f, 'Inicie a cadeia.', new Date());
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    const { childId, grandchildId } = await insertTwoLevelDelegation(
      f,
      parentId,
      parent.triggerMessageId,
      'running',
      'queued',
    );

    await engine.executeRun(parentId);

    const descendants = await f.db
      .select({ id: schema.agentRuns.id, status: schema.agentRuns.status })
      .from(schema.agentRuns)
      .where(inArray(schema.agentRuns.id, [childId, grandchildId]));
    expect(await engine.loadRun(parentId)).toMatchObject({ status: 'failed' });
    expect(descendants).toEqual(
      expect.arrayContaining([
        { id: childId, status: 'canceled' },
        { id: grandchildId, status: 'canceled' },
      ]),
    );
  } finally {
    await f.close();
  }
});

it('A5: recoverStaleRuns cancela uma cascata de duas filhas', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'unused', sessionId: null };
        },
      }),
    });
    const parentId = await insertRun(f, 'Inicie a cadeia.', new Date());
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    const { childId, grandchildId } = await insertTwoLevelDelegation(
      f,
      parentId,
      parent.triggerMessageId,
      'running',
      'waiting_input',
    );
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running', heartbeatAt: new Date(0) })
      .where(eq(schema.agentRuns.id, parentId));

    expect(await engine.recoverStaleRuns(1)).toBe(1);

    const descendants = await f.db
      .select({ id: schema.agentRuns.id, status: schema.agentRuns.status })
      .from(schema.agentRuns)
      .where(inArray(schema.agentRuns.id, [childId, grandchildId]));
    expect(await engine.loadRun(parentId)).toMatchObject({
      status: 'failed',
      errorCode: 'stale',
    });
    expect(descendants).toEqual(
      expect.arrayContaining([
        { id: childId, status: 'canceled' },
        { id: grandchildId, status: 'canceled' },
      ]),
    );
  } finally {
    await f.close();
  }
});

it('A6: aprovar enquanto uma filha está ativa deixa a mãe esperando a filha', async () => {
  const f = await createEngineFixture();
  try {
    const targetId = newId();
    await f.db.insert(schema.agents).values({
      id: targetId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: targetId,
    });
    const parentId = await insertRun(f, 'start', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running' })
      .where(eq(schema.agentRuns.id, parentId));
    const ctx: TurnCtx = {
      orgId: f.orgId,
      runId: parentId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMemberId: f.memberId,
      turnSeq: 1,
    };
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    await gateway.call(ctx, {
      name: 'delegate',
      input: { agent: 'revisor', task: 'Confira o diff.' },
    });
    await gateway.permission(ctx, {
      tool: 'Read',
      input: { file_path: '/etc/hosts' },
      workdir: '/work/agent',
      home: '/home/runner',
    });
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval' })
      .where(eq(schema.agentRuns.id, parentId));
    const [approval] = await f.db.select().from(schema.approvals);
    if (!approval) throw new Error('Approval missing');
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: approval.id,
      memberId: f.memberId,
      decision: 'approve',
    });
    expect(await f.engine.loadRun(parentId)).toMatchObject({
      status: 'waiting_agents',
    });

    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: (agent) => ({
        kind: 'claude_code',
        async *run() {
          yield {
            type: 'done',
            text: `Resultado ${agent.handle}`,
            sessionId: null,
          };
        },
      }),
    });
    const [child] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.parentRunId, parentId));
    if (!child) throw new Error('Child run missing');
    await engine.executeRun(child.id);
    const [resumedParent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    expect(resumedParent).toMatchObject({
      status: 'queued',
      turnSeq: 2,
    });
    expect(
      f.queue.jobs.filter((job) => job.payload.runId === parentId),
    ).toMatchObject([{ jobKey: `run:${parentId}:2`, priority: 0 }]);
  } finally {
    await f.close();
  }
});

it('A6: silêncio com filha ativa preserva a sessão da mãe em waiting_agents', async () => {
  const f = await createEngineFixture();
  try {
    const targetId = newId();
    await f.db.insert(schema.agents).values({
      id: targetId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: targetId,
    });
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          const turnCtx = requireTurnCtx(turn);
          await gateway.call(turnCtx, {
            name: 'delegate',
            input: { agent: 'revisor', task: 'Revise o texto.' },
          });
          await gateway.call(turnCtx, { name: 'stay_silent', input: {} });
          yield { type: 'done', text: '', sessionId: 'parent-session' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());

    await engine.executeRun(runId);

    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_agents',
    });
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    expect(run?.brainSessionId).toBe('parent-session');
  } finally {
    await f.close();
  }
});

it('A6: waiting_input coexiste com filha ativa e vira waiting_agents ao responder', async () => {
  const f = await createEngineFixture();
  try {
    const targetId = newId();
    await f.db.insert(schema.agents).values({
      id: targetId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: targetId,
    });
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          const turnCtx = requireTurnCtx(turn);
          await gateway.call(turnCtx, {
            name: 'delegate',
            input: { agent: 'revisor', task: 'Revise a proposta.' },
          });
          await gateway.call(turnCtx, {
            name: 'ask_user',
            input: { question: 'Qual formato devo usar?' },
          });
          yield { type: 'done', text: '', sessionId: 'parent-session' };
        },
      }),
    });
    const parentId = await insertRun(f, 'Prepare a resposta.', new Date());
    await engine.executeRun(parentId);
    expect(await engine.loadRun(parentId)).toMatchObject({
      status: 'waiting_input',
    });
    const [question] = await f.db.select().from(schema.agentQuestions);
    if (!question) throw new Error('Question missing');

    await gateway.answerQuestion({
      orgId: f.orgId,
      questionId: question.id,
      memberId: f.memberId,
      answer: 'Markdown',
    });

    expect(await engine.loadRun(parentId)).toMatchObject({
      status: 'waiting_agents',
    });
    expect(
      f.queue.jobs.filter((job) => job.payload.runId === parentId),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A6: filha concluída não retoma mãe enquanto aprovação está pendente', async () => {
  const f = await createEngineFixture();
  try {
    const targetId = newId();
    await f.db.insert(schema.agents).values({
      id: targetId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: targetId,
    });
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const parentEngine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          const turnCtx = requireTurnCtx(turn);
          await gateway.call(turnCtx, {
            name: 'delegate',
            input: { agent: 'revisor', task: 'Revise a proposta.' },
          });
          await gateway.permission(turnCtx, {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield { type: 'done', text: '', sessionId: 'parent-session' };
        },
      }),
    });
    const parentId = await insertRun(f, 'Prepare a resposta.', new Date());
    await parentEngine.executeRun(parentId);
    expect(await parentEngine.loadRun(parentId)).toMatchObject({
      status: 'waiting_approval',
    });
    const [child] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.parentRunId, parentId));
    if (!child) throw new Error('Child run missing');
    const childEngine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'Revisado.', sessionId: null };
        },
      }),
    });

    await childEngine.executeRun(child.id);

    expect(await parentEngine.loadRun(parentId)).toMatchObject({
      status: 'waiting_approval',
    });
    expect(
      f.queue.jobs.filter((job) => job.payload.runId === parentId),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it('R5: persiste brainSessionId na mesma transação do CAS running para done', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: 'ok', sessionId: 's1' };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.db.$client.exec(
      `CREATE FUNCTION reject_running_session_update() RETURNS trigger AS $$ BEGIN IF NEW.status = 'running' AND NEW.brain_session_id IS DISTINCT FROM OLD.brain_session_id THEN RAISE EXCEPTION 'session update before done CAS'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql; CREATE TRIGGER reject_running_session_update BEFORE UPDATE ON agent_runs FOR EACH ROW EXECUTE FUNCTION reject_running_session_update();`,
    );
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'done' });
    expect(
      (await f.db.select().from(schema.agentRuns))[0]?.brainSessionId,
    ).toBe('s1');
  } finally {
    await f.close();
  }
});

it('A7/R3: CAS e passo context são atômicos antes de iniciar o cérebro', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const triggerId = newId();
    const runId = newId();
    await f.db.insert(schema.messages).values({
      id: triggerId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: '@yardie',
      hop: 0,
    });
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: triggerId,
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await f.db.$client.exec(
      `CREATE FUNCTION reject_context() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'context rejected'; END; $$ LANGUAGE plpgsql; CREATE TRIGGER reject_context BEFORE INSERT ON agent_run_steps FOR EACH ROW WHEN (NEW.kind = 'context') EXECUTE FUNCTION reject_context();`,
    );
    await f.engine.executeRun(runId).catch(() => undefined);
    expect((await f.engine.loadRun(runId)).status).toBe('queued');
    expect(await f.db.select().from(schema.agentRunSteps)).toHaveLength(0);
    expect(f.events).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A7: retoma a sessão com mensagens novas e systemPrompt estável', async () => {
  const turns: Array<{
    resumeSessionId: string | null;
    prompt: string;
    systemPrompt: string;
  }> = [];
  let invocation = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push({
        resumeSessionId: turn.resumeSessionId,
        prompt: turn.prompt,
        systemPrompt: turn.systemPrompt,
      });
      invocation++;
      yield {
        type: 'done',
        text: 'resposta',
        sessionId: invocation === 1 ? 'session-a' : 'session-b',
      };
    },
  }));
  try {
    const base = Date.UTC(2026, 0, 1);
    for (let i = 0; i < 20; i++)
      await insertChannelMessage(f, `anterior-${i}`, new Date(base + i * 1000));
    const first = await insertRun(f, 'gatilho-1', new Date(base + 20_000));
    await f.engine.executeRun(first);
    await insertChannelMessage(f, 'nova-a', new Date(base + 21_000));
    await insertChannelMessage(f, 'nova-b', new Date(base + 22_000));
    const second = await insertRun(f, 'gatilho-2', new Date(base + 23_000));
    await f.engine.executeRun(second);
    expect(turns[0]?.prompt).toContain('anterior-0');
    expect(turns[0]?.prompt).toContain('anterior-19');
    expect(turns[1]).toMatchObject({ resumeSessionId: 'session-a' });
    expect(turns[1]?.prompt).toContain('nova-a');
    expect(turns[1]?.prompt).toContain('nova-b');
    expect(turns[1]?.prompt).not.toContain('anterior-0');
    expect(turns[0]?.systemPrompt).toBe(turns[1]?.systemPrompt);
  } finally {
    await f.close();
  }
});

it.each([
  'memory',
  'team memory',
  'skill target',
  'team skill target',
  'tools',
] as const)(
  'A7: inicia sessão nova quando memória, times, skills ou ferramentas mudam (%s)',
  async (scenario) => {
    const turns: Array<{ resumeSessionId: string | null; prompt: string }> = [];
    const f = await createEngineFixture(() => ({
      kind: 'claude_code',
      async *run(turn) {
        turns.push({
          resumeSessionId: turn.resumeSessionId,
          prompt: turn.prompt,
        });
        yield {
          type: 'done',
          text: 'ok',
          sessionId: `session-${turns.length}`,
        };
      },
    }));
    try {
      if (scenario === 'team memory') {
        const teamId = newId();
        await f.db.insert(schema.teams).values({
          id: teamId,
          orgId: f.orgId,
          name: 'Review',
          leaderAgentId: f.yardieId,
        });
        await f.db
          .insert(schema.teamMembers)
          .values({ teamId, agentId: f.yardieId });
      }
      if (scenario === 'skill target') {
        const skillId = newId();
        await f.db.insert(schema.skills).values({
          id: skillId,
          orgId: f.orgId,
          name: 'Review',
          whenToUse: 'Review',
          scope: 'agents',
        });
        await f.db
          .insert(schema.skillAgents)
          .values({ skillId, agentId: f.yardieId });
      }
      if (scenario === 'team skill target') {
        const teamId = newId();
        await f.db.insert(schema.teams).values({
          id: teamId,
          orgId: f.orgId,
          name: 'Team skill target',
          leaderAgentId: f.outsiderAgentId,
        });
        await f.db
          .insert(schema.teamMembers)
          .values({ teamId, agentId: f.yardieId });
        const skillId = newId();
        await f.db.insert(schema.skills).values({
          id: skillId,
          orgId: f.orgId,
          name: 'Team skill',
          whenToUse: 'Team skill use',
          scope: 'teams',
        });
        await f.db.insert(schema.skillTeams).values({ skillId, teamId });
      }
      const first = await insertRun(
        f,
        'first',
        new Date('2026-01-01T00:00:00Z'),
      );
      await f.engine.executeRun(first);
      if (scenario === 'memory') {
        await f.db
          .update(schema.agents)
          .set({ memory: 'Remember the new magic word.' })
          .where(eq(schema.agents.id, f.yardieId));
      } else if (scenario === 'team memory') {
        await f.db.update(schema.teams).set({ memory: 'Team memory changed.' });
      } else if (scenario === 'skill target') {
        await f.db.delete(schema.skillAgents);
      } else if (scenario === 'team skill target') {
        await f.db.delete(schema.skillTeams);
      } else {
        await f.db
          .update(schema.agents)
          .set({ tools: ['Read'] })
          .where(eq(schema.agents.id, f.yardieId));
      }
      const second = await insertRun(
        f,
        'second',
        new Date('2026-01-01T00:00:01Z'),
      );
      await f.engine.executeRun(second);
      expect(turns[0]?.resumeSessionId).toBeNull();
      expect(turns[1]?.resumeSessionId).toBeNull();
      expect(turns[1]?.prompt).toContain('first');
      const [context] = await f.db
        .select()
        .from(schema.agentRunSteps)
        .where(
          and(
            eq(schema.agentRunSteps.runId, second),
            eq(schema.agentRunSteps.kind, 'context'),
          ),
        );
      expect(context?.data).toMatchObject({
        resumedSession: false,
        promptChanged: true,
      });
      expect(context?.data).toHaveProperty('resumedSession', false);
    } finally {
      await f.close();
    }
  },
);

it('R3: usa as 20 mensagens mais recentes antes do gatilho, com ou sem sessão', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield { type: 'done', text: 'ok', sessionId: 'session-a' };
    },
  }));
  try {
    const base = Date.UTC(2027, 0, 1);
    for (let i = 0; i < 25; i++)
      await insertChannelMessage(f, `antes-${i}`, new Date(base + i * 1000));
    const first = await insertRun(
      f,
      'gatilho-inicial',
      new Date(base + 25_000),
    );
    await f.engine.executeRun(first);
    expect(prompts[0]).toContain('antes-5');
    expect(prompts[0]).toContain('antes-24');
    expect(prompts[0]).not.toContain('antes-4');

    for (let i = 0; i < 25; i++)
      await insertChannelMessage(
        f,
        `nova-${i}`,
        new Date(base + 26_000 + i * 1000),
      );
    const second = await insertRun(
      f,
      'gatilho-retomado',
      new Date(base + 51_000),
    );
    await f.engine.executeRun(second);
    expect(prompts[1]).toContain('nova-5');
    expect(prompts[1]).toContain('nova-24');
    expect(prompts[1]).not.toContain('nova-4');
    expect(prompts[1]).not.toContain('antes-24');
  } finally {
    await f.close();
  }
});

it('R3: ordena gatilhos e contexto pelo id quando created_at empata', async () => {
  const turns: Array<{ resumeSessionId: string | null; prompt: string }> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push({
        resumeSessionId: turn.resumeSessionId,
        prompt: turn.prompt,
      });
      yield { type: 'done', text: 'ok', sessionId: 's1' };
    },
  }));
  try {
    const createdAt = new Date(Date.UTC(2027, 0, 1));
    await f.db.insert(schema.messages).values([
      {
        id: 'trigger-a',
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'member',
        authorMemberId: f.memberId,
        body: 'primeiro',
        hop: 0,
        createdAt,
      },
      {
        id: 'trigger-m',
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'member',
        authorMemberId: f.memberId,
        body: 'meio',
        hop: 0,
        createdAt,
      },
      {
        id: 'trigger-z',
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'member',
        authorMemberId: f.memberId,
        body: 'atual',
        hop: 0,
        createdAt,
      },
    ]);
    await f.db.insert(schema.agentRuns).values({
      id: 'run-a',
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: 'trigger-a',
      status: 'queued',
      hop: 0,
      createdAt,
      transcript: { version: 1, turns: [] },
    });
    await f.engine.executeRun('run-a');
    await f.db.insert(schema.agentRuns).values({
      id: 'run-z',
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: 'trigger-z',
      status: 'queued',
      hop: 0,
      createdAt,
      transcript: { version: 1, turns: [] },
    });
    await f.engine.executeRun('run-z');
    expect(turns[1]?.resumeSessionId).toBe('s1');
    expect(turns[1]?.prompt).toContain('[Member] meio');
  } finally {
    await f.close();
  }
});

it('R3: mostra nomes de pessoas e handles de agentes no contexto', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const base = Date.UTC(2027, 0, 1);
    const createdAt = new Date(base);
    await insertChannelMessage(f, 'fala de pessoa', createdAt);
    await f.db.insert(schema.messages).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'agent',
      authorAgentId: f.yardieId,
      body: 'fala de agente',
      hop: 1,
      createdAt: new Date(base + 1000),
    });
    const runId = await insertRun(f, 'gatilho', new Date(base + 2000));
    await f.engine.executeRun(runId);
    expect(prompts[0]).toContain('[Member] fala de pessoa');
    expect(prompts[0]).toContain('[@yardie] fala de agente');
  } finally {
    await f.close();
  }
});

it('A6: prompt do turno inclui elenco e papel sem alterar o system prompt', async () => {
  const turns: Array<{ prompt: string; systemPrompt: string }> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push({ prompt: turn.prompt, systemPrompt: turn.systemPrompt });
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const reviewerId = newId();
    await f.db.insert(schema.agents).values({
      id: reviewerId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      description: 'Revisões de código',
      instructions: 'Revise.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: reviewerId,
    });
    const chiefRun = await insertRun(f, 'Pode ajudar?', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'chief' })
      .where(eq(schema.agentRuns.id, chiefRun));
    await f.engine.executeRun(chiefRun);
    const mentionRun = await insertRun(f, '@yardie outra pergunta', new Date());
    await f.engine.executeRun(mentionRun);

    expect(turns).toHaveLength(2);
    expect(turns[0]?.prompt).toContain(
      'Agentes neste canal:\n@revisor — Revisor: Revisões de código',
    );
    expect(turns[0]?.prompt).not.toContain('@yardie —');
    expect(turns[0]?.prompt).toContain(
      'Se for conversa entre pessoas, chame `stay_silent` e não escreva nada.',
    );
    expect(turns[0]?.systemPrompt).not.toContain('Agentes neste canal:');
    expect(turns[1]?.systemPrompt).toBe(turns[0]?.systemPrompt);
  } finally {
    await f.close();
  }
});

it('A8: prompt de chefe respeita a ordem fixa de contexto, mensagem e regras', async () => {
  let prompt = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompt = turn.prompt;
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, 'mensagem atual', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'chief' })
      .where(eq(schema.agentRuns.id, runId));

    await f.engine.executeRun(runId);

    expect(prompt).toBe(
      [
        'Contexto recente do canal (não responda a isto):',
        '---',
        'Responda agora a Member: mensagem atual',
        'Responda só à mensagem atual; não comente suas respostas ou silêncios anteriores. Para pedir algo a outro agente use `delegate`; @menção no seu texto não chama ninguém. Se a pessoa pedir para você acionar outro agente ("pede pro X", "pergunta ao X"), use `delegate` em vez de responder você mesmo. Para falar em outro canal ou com alguém diretamente, use `send_message`.',
        'Se for conversa entre pessoas, chame `stay_silent` e não escreva nada. Se outro agente do elenco é mais adequado, use `delegate`. Se pedirem que agentes conversem ou debatam entre si, use `start_conversation` com os participantes e o tema. Senão, faça você mesmo.',
      ].join('\n'),
    );
  } finally {
    await f.close();
  }
});

it('A3: prompt de tarefa orienta comunicação pelo send_message', async () => {
  let prompt = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompt = turn.prompt;
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Avisar o canal',
      criteria: ['O canal recebeu a mensagem'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await f.engine.executeRun(runId);

    expect(prompt).toContain(
      'Se a tarefa pede comunicar algo no chat, use `send_message`; seu texto final não aparece no chat.',
    );
  } finally {
    await f.close();
  }
});

it('A4: execução message usa D3 do canal e posta a resposta no mesmo canal', async () => {
  let prompt = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompt = turn.prompt;
      yield { type: 'done', text: 'Resposta do Yardie.', sessionId: null };
    },
  }));
  try {
    const revisorId = newId();
    await f.db.insert(schema.agents).values({
      id: revisorId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      role: 'agent',
      instructions: '',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: revisorId,
    });
    const base = Date.UTC(2026, 10, 17, 12);
    await insertChannelMessage(f, 'Contexto anterior.', new Date(base));
    const triggerMessageId = newId();
    const runId = newId();
    await f.db.insert(schema.messages).values({
      id: triggerMessageId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'agent',
      authorAgentId: revisorId,
      body: 'Pode revisar esta proposta?',
      hop: 1,
      rootMessageId: (
        await f.db
          .select({ id: schema.messages.id })
          .from(schema.messages)
          .where(eq(schema.messages.authorMemberId, f.memberId))
      )[0]?.id,
      createdAt: new Date(base + 1000),
    });
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId,
      status: 'queued',
      turnSeq: 1,
      hop: 1,
      reason: 'message',
      transcript: { version: 1, turns: [] },
    });

    await f.engine.executeRun(runId);

    expect(prompt).toContain('[Member] Contexto anterior.');
    expect(prompt).toContain(
      'Responda agora a @revisor: Pode revisar esta proposta?',
    );
    const [reply] = await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.runId, runId));
    expect(reply).toMatchObject({
      channelId: f.channelId,
      authorAgentId: f.yardieId,
      body: 'Resposta do Yardie.',
    });
  } finally {
    await f.close();
  }
});

it('A8: prompt de filha usa task exata após contexto e elenco', async () => {
  let prompt = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompt = turn.prompt;
      yield { type: 'done', text: 'feito', sessionId: null };
    },
  }));
  try {
    const base = Date.UTC(2026, 10, 17, 12);
    const parentId = await insertRun(
      f,
      'Mensagem original.',
      new Date(base + 1000),
    );
    const [parent] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, parentId));
    if (!parent) throw new Error('Parent run missing');
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_agents' })
      .where(eq(schema.agentRuns.id, parentId));
    await insertChannelMessage(f, 'Contexto anterior.', new Date(base));
    const reviewerId = newId();
    await f.db.insert(schema.agents).values({
      id: reviewerId,
      orgId: f.orgId,
      name: 'Revisor',
      handle: 'revisor',
      description: 'Analisa argumentos.',
      instructions: 'Revise.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: reviewerId,
    });
    const childId = newId();
    await f.db.insert(schema.agentRuns).values({
      id: childId,
      orgId: f.orgId,
      agentId: reviewerId,
      channelId: f.channelId,
      triggerMessageId: parent.triggerMessageId,
      status: 'queued',
      turnSeq: 1,
      hop: 1,
      reason: 'handoff',
      parentRunId: parentId,
      task: 'Compare os argumentos sem resumir o contexto.',
      createdAt: new Date(base + 2000),
      transcript: { version: 1, turns: [] },
    });
    await f.engine.executeRun(childId);

    expect(prompt).toBe(
      [
        'Contexto recente do canal (não responda a isto):',
        '[Member] Contexto anterior.',
        '[Member] Mensagem original.',
        '---',
        '@yardie pediu: Compare os argumentos sem resumir o contexto.',
        'Agentes neste canal:\n@yardie — Yardie: ',
        'Responda só à mensagem atual; não comente suas respostas ou silêncios anteriores. Para pedir algo a outro agente use `delegate`; @menção no seu texto não chama ninguém. Se a pessoa pedir para você acionar outro agente ("pede pro X", "pergunta ao X"), use `delegate` em vez de responder você mesmo. Para falar em outro canal ou com alguém diretamente, use `send_message`.',
      ].join('\n'),
    );
  } finally {
    await f.close();
  }
});

it('R3: trunca cada mensagem a 2000 caracteres e grava dados do passo context', async () => {
  const turns: Array<{ prompt: string; systemPromptLength: number }> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push({
        prompt: turn.prompt,
        systemPromptLength: turn.systemPrompt.length,
      });
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const base = Date.UTC(2027, 0, 1);
    await insertChannelMessage(f, 'x'.repeat(2500), new Date(base));
    const runId = await insertRun(f, 'gatilho', new Date(base + 1000));
    await f.engine.executeRun(runId);
    const prompt = turns[0]?.prompt ?? '';
    expect(prompt).toContain(`[Member] ${'x'.repeat(2000)}`);
    expect(prompt).not.toContain('x'.repeat(2001));
    const contextStep = (await f.db.select().from(schema.agentRunSteps)).find(
      (step) => step.kind === 'context',
    );
    expect(contextStep?.data).toMatchObject({
      promptLength: prompt.length,
      systemPromptLength: turns[0]?.systemPromptLength,
      resumedSession: false,
      messageCount: 2,
    });
  } finally {
    await f.close();
  }
});

it('A8: retentativas usam novo job e falha final publica transições', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'error',
        code: 'timeout',
        message: 'try again',
        retryable: true,
      };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'queued',
      errorCode: 'timeout',
    });
    expect(f.queue.jobs[0]).toMatchObject({
      jobKey: `run:${runId}:2`,
      priority: 0,
    });
    expect(f.queue.jobs[0]?.runAt?.getTime()).toBeGreaterThanOrEqual(
      Date.now() + 4900,
    );
    expect(f.queue.jobs[0]?.runAt?.getTime()).toBeLessThanOrEqual(
      Date.now() + 5100,
    );
    for (let attempt = 2; attempt <= 4; attempt++)
      await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'timeout',
    });
    expect((await f.db.select().from(schema.agentRuns))[0]).toMatchObject({
      turnSeq: 4,
      attempts: 4,
    });
    expect(f.queue.jobs.map((job) => job.jobKey)).toEqual(
      [2, 3, 4].map((seq) => `run:${runId}:${seq}`),
    );
    expect(f.queue.jobs).toHaveLength(3);
    expect(
      (f.events as Array<{ type: string }>).filter(
        (event) => event.type === 'run.updated',
      ),
    ).toHaveLength(8);
  } finally {
    await f.close();
  }
});

it('A8: relógio injetado controla atrasos de 30s e 120s até a 4ª tentativa', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'error',
        code: 'timeout',
        message: 'try again',
        retryable: true,
      };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    const base = Date.UTC(2027, 0, 1);
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      clock: () => new Date(base),
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield {
            type: 'error',
            code: 'timeout',
            message: 'try again',
            retryable: true,
          };
        },
      }),
      events: { publish() {} },
    });
    for (let attempt = 1; attempt <= 4; attempt++)
      await engine.executeRun(runId);
    const run = (await f.db.select().from(schema.agentRuns))[0];
    expect(run).toMatchObject({ status: 'failed', attempts: 4 });
    expect(f.queue.jobs.map((job) => job.runAt?.getTime())).toEqual([
      base + 5_000,
      base + 30_000,
      base + 120_000,
    ]);
  } finally {
    await f.close();
  }
});

it('A9: cli_not_logged_in é permanente e grava passo error', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'error',
        code: 'cli_not_logged_in',
        message: 'login',
        retryable: false,
      };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'cli_not_logged_in',
    });
    expect(
      (await f.db.select().from(schema.agentRunSteps)).map((step) => step.kind),
    ).toEqual(['context', 'error']);
  } finally {
    await f.close();
  }
});

it('A11: done vazio falha como empty_reply sem inserir mensagem', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '  ', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'empty_reply',
    });
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('lembra uma vez no fim da tarefa e bloqueia se o agente continuar sem concluir', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text: 'Ainda estou trabalhando.',
        sessionId: 'task-session',
      };
    },
  }));
  try {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Atualizar documentação',
      description: 'Documentar o fluxo de instalação.',
      criteria: ['Instalação documentada'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await f.engine.executeRun(runId);
    expect((await f.engine.loadRun(runId)).status).toBe('queued');
    expect(
      (
        await f.db
          .select({ turnSeq: schema.agentRuns.turnSeq })
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, runId))
      )[0]?.turnSeq,
    ).toBe(2);
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_progress',
      blocker: null,
    });
    expect(f.queue.jobs[1]).toMatchObject({
      jobKey: `run:${runId}:2`,
      priority: 0,
    });

    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'done' });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: {
        by: 'system',
        code: 'no_completion',
        reason: 'O agente terminou sem concluir nem reportar impedimento.',
      },
    });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(
      'Você ainda não concluiu a tarefa. Chame `complete_task` com evidência para cada critério, ou `report_blocker` se não puder.',
    );
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).map(({ kind }) => kind),
    ).toEqual(['created', 'started', 'reminded', 'blocked']);
  } finally {
    await f.close();
  }
});

it('does not mark a blank task turn as empty_reply when it records a reminder', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '', sessionId: 'task-session' };
    },
  }));
  try {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Finish task',
      criteria: ['The task is finished'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await f.engine.executeRun(runId);

    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'queued',
      errorCode: null,
    });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_progress',
    });
    const [reminder] = await f.db
      .select({ reminders: schema.tasks.reminders })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, task.id));
    expect(reminder?.reminders).toBe(1);
    expect(
      (await f.db.select().from(schema.agentRunSteps)).some(
        ({ kind, data }) =>
          kind === 'error' &&
          data !== null &&
          typeof data === 'object' &&
          'code' in data &&
          data.code === 'empty_reply',
      ),
    ).toBe(false);

    await f.engine.executeRun(runId);

    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'done',
      errorCode: null,
    });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: { code: 'no_completion' },
    });
    expect(
      (await f.db.select().from(schema.agentRunSteps)).some(
        ({ kind, data }) =>
          kind === 'error' &&
          data !== null &&
          typeof data === 'object' &&
          'code' in data &&
          data.code === 'empty_reply',
      ),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

it('waits for task children without reminders and wakes the owner after the last closes', async () => {
  const prompts: string[] = [];
  const turns: BrainTurn[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      turns.push(turn);
      yield {
        type: 'done',
        text: 'I will wait for the subtasks.',
        sessionId: null,
      };
    },
  }));
  try {
    const root = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Prepare launch kit',
      criteria: ['All deliverables are ready'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const doneChild = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'agent', agentId: f.yardieId },
      title: 'Write release notes',
      criteria: ['Release notes are written'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.outsiderAgentId,
      parentTaskId: root.id,
    });
    const canceledChild = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'agent', agentId: f.yardieId },
      title: 'Prepare social assets',
      criteria: ['Social assets are ready'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
      parentTaskId: root.id,
    });
    const rootRunId = f.queue.jobs[0]?.payload.runId;
    const doneChildRunId = f.queue.jobs[1]?.payload.runId;
    if (!rootRunId || !doneChildRunId)
      throw new Error('Root and child runs were not queued');

    await f.engine.executeRun(rootRunId);
    expect(await f.engine.loadRun(rootRunId)).toMatchObject({ status: 'done' });
    expect(await f.engine.loadTask(f.orgId, root.id)).toMatchObject({
      status: 'in_progress',
      attempts: 0,
      blocker: null,
    });
    expect(
      (await f.engine.loadTaskEvents(f.orgId, root.id)).map(({ kind }) => kind),
    ).toContain('waiting_children');
    expect(
      (await f.engine.loadTaskEvents(f.orgId, root.id)).map(({ kind }) => kind),
    ).not.toContain('reminded');
    expect(turns[0]?.addDirs).toEqual([
      `orgs/${f.orgId}/workspace`,
      `orgs/${f.orgId}/agents/${f.yardieId}`,
      `tasks/${root.id.slice(0, 12)}`,
    ]);

    const doneChildRow = await f.db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, doneChild.id));
    const childCriterionId = doneChildRow[0]?.criteria[0]?.id;
    if (!childCriterionId) throw new Error('Child criterion is missing');
    await f.db
      .update(schema.tasks)
      .set({ status: 'in_review' })
      .where(eq(schema.tasks.id, doneChild.id));
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'done', finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, doneChildRunId));
    await f.db.insert(schema.taskEvents).values({
      id: newId(),
      taskId: doneChild.id,
      orgId: f.orgId,
      seq: 3,
      kind: 'submitted',
      actorAgentId: f.yardieId,
      data: {
        summary: 'Release notes published',
        evidence: [{ criterionId: childCriterionId, text: 'Notes link' }],
      },
    });
    const [childAnchor] = await f.db
      .select({ id: schema.messages.id })
      .from(schema.messages)
      .where(eq(schema.messages.taskId, doneChild.id));
    if (!childAnchor) throw new Error('Child task anchor is missing');
    const verifyRunId = newId();
    await f.db.insert(schema.agentRuns).values({
      id: verifyRunId,
      orgId: f.orgId,
      agentId: f.outsiderAgentId,
      channelId: f.channelId,
      triggerMessageId: childAnchor.id,
      status: 'running',
      hop: 0,
      turnSeq: 1,
      reason: 'verify',
      taskId: doneChild.id,
      transcript: { version: 1, turns: [] },
    });
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const approved = await gateway.call(
      {
        orgId: f.orgId,
        runId: verifyRunId,
        agentId: f.outsiderAgentId,
        channelId: f.channelId,
        triggerMemberId: f.memberId,
        turnSeq: 1,
      },
      { name: 'approve_task', input: {} },
    );
    expect(approved.isError).toBe(false);
    expect(f.queue.jobs).toHaveLength(3);

    await f.engine.cancelTask({
      orgId: f.orgId,
      taskId: canceledChild.id,
      memberId: f.memberId,
    });
    expect(f.queue.jobs).toHaveLength(4);
    const resumedParentRunId = f.queue.jobs[3]?.payload.runId;
    if (!resumedParentRunId) throw new Error('Parent wake was not queued');
    expect(await f.engine.loadRun(resumedParentRunId)).toMatchObject({
      taskId: root.id,
      reason: 'task',
      status: 'queued',
    });
    const wakeEvents = (await f.engine.loadTaskEvents(f.orgId, root.id)).filter(
      ({ kind, data }) =>
        kind === 'started' &&
        typeof data === 'object' &&
        data !== null &&
        'reason' in data &&
        data.reason === 'children_completed',
    );
    expect(wakeEvents).toHaveLength(1);

    await f.engine.executeRun(resumedParentRunId);
    expect(prompts[1]).toContain('Todas as subtarefas terminaram');
    expect(prompts[1]).toContain(
      'Write release notes (done): Release notes published',
    );
    expect(prompts[1]).toContain('Prepare social assets (canceled)');
    expect(turns[1]?.addDirs).toEqual([
      `orgs/${f.orgId}/workspace`,
      `orgs/${f.orgId}/agents/${f.yardieId}`,
      `tasks/${root.id.slice(0, 12)}`,
    ]);
  } finally {
    await f.close();
  }
});

it('does not mark a blank task turn as empty_reply after complete_task', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      await gateway.call(requireTurnCtx(turn), {
        name: 'mcp__yard__complete_task',
        input: {
          summary: 'Task complete',
          evidence: [{ criterionId, text: 'The criterion is met.' }],
        },
      });
      yield { type: 'done', text: '', sessionId: 'task-session' };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Finish task',
      criteria: ['The task is finished'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await f.engine.executeRun(runId);

    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'done',
      errorCode: null,
    });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_review',
    });
    expect(f.queue.jobs).toHaveLength(2);
  } finally {
    await f.close();
  }
});

it('creates verification and ends the task run when completion is followed by a retryable failure', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      await gateway.call(requireTurnCtx(turn), {
        name: 'mcp__yard__complete_task',
        input: {
          summary: 'Task complete',
          evidence: [{ criterionId, text: 'The criterion is met.' }],
        },
      });
      yield {
        type: 'error',
        code: 'crashed',
        message: 'retry after completion',
        retryable: true,
      };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Finish once',
      criteria: ['The task is finished'],
      assignee: { kind: 'agent', id: f.yardieId },
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const taskRunId = f.queue.jobs[0]?.payload.runId;
    if (!taskRunId) throw new Error('Task run was not queued');

    await f.engine.executeRun(taskRunId);

    expect(await f.engine.loadRun(taskRunId)).toMatchObject({
      status: 'failed',
    });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_review',
    });
    const runs = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    expect(runs.filter(({ reason }) => reason === 'verify')).toHaveLength(1);
    expect(runs.filter(({ reason }) => reason === 'task')).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('resumes a rejected task if the verification turn fails retryably', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      const verify = turn.prompt.includes('Verifique cada critério');
      const action = verify ? 'reject_task' : 'complete_task';
      await gateway.call(requireTurnCtx(turn), {
        name: `mcp__yard__${action}`,
        input: verify
          ? { reason: 'The criterion is missing.', failed: [criterionId] }
          : {
              summary: 'Task complete',
              evidence: [{ criterionId, text: 'The criterion is met.' }],
            },
      });
      if (verify)
        yield {
          type: 'error',
          code: 'crashed',
          message: 'verify failed after rejection',
          retryable: true,
        };
      else yield { type: 'done', text: 'Submitted', sessionId: null };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Review and redo',
      criteria: ['The task is finished'],
      assignee: { kind: 'agent', id: f.yardieId },
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const taskRunId = f.queue.jobs[0]?.payload.runId;
    if (!taskRunId) throw new Error('Task run was not queued');
    await f.engine.executeRun(taskRunId);
    const [verifyRun] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.taskId, task.id),
          eq(schema.agentRuns.reason, 'verify'),
        ),
      );
    if (!verifyRun) throw new Error('Verify run was not queued');

    await f.engine.executeRun(verifyRun.id);

    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_progress',
    });
    const taskRuns = await f.db
      .select()
      .from(schema.agentRuns)
      .where(
        and(
          eq(schema.agentRuns.taskId, task.id),
          eq(schema.agentRuns.reason, 'task'),
        ),
      );
    expect(taskRuns).toHaveLength(2);
    expect(taskRuns[1]).toMatchObject({ status: 'queued' });
  } finally {
    await f.close();
  }
});

it('executa tarefa, nova sessão de verificação e aprovação sem passos MCP soltos', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const verifySessions: Array<string | null> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      const verify = turn.prompt.includes('Verifique cada critério');
      const action = verify ? 'approve_task' : 'complete_task';
      const input = verify
        ? { note: 'Evidência validada.' }
        : {
            summary: 'Documentação atualizada.',
            evidence: [{ criterionId, text: 'A seção de instalação existe.' }],
          };
      if (verify) verifySessions.push(turn.resumeSessionId);
      const toolUseId = `task-tool-${verify ? 'verify' : 'complete'}`;
      yield {
        type: 'tool_call',
        toolUseId,
        name: `mcp__yard__${action}`,
        input,
        origin: 'native',
      };
      const outcome = await gateway.call(requireTurnCtx(turn), {
        name: `mcp__yard__${action}`,
        input,
      });
      yield {
        type: 'tool_result',
        toolUseId,
        ok: !outcome.isError,
        output: outcome.content,
      };
      yield {
        type: 'text_delta',
        text: verify
          ? 'Aprovei a tarefa.'
          : 'Postei no canal e enviei para verificação.',
      };
      yield {
        type: 'done',
        text: verify ? 'Tarefa aprovada.' : 'Trabalho concluído.',
        sessionId: 'assignee-session',
      };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          f.events.push(event);
        },
      },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Atualizar README',
      description: 'Documentar instalação.',
      criteria: ['A seção de instalação existe'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const taskRunId = f.queue.jobs[0]?.payload.runId;
    if (!taskRunId) throw new Error('Task run was not queued');

    await f.engine.executeRun(taskRunId);
    expect((await f.engine.loadTask(f.orgId, task.id)).status).toBe(
      'in_review',
    );
    const verifyRunId = f.queue.jobs[1]?.payload.runId;
    if (!verifyRunId) throw new Error('Verify run was not queued');
    expect(f.queue.jobs[1]).toMatchObject({ priority: 1 });
    const taskRuns = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.taskId, task.id));
    expect(
      taskRuns.filter(({ status }) =>
        [
          'queued',
          'running',
          'waiting_approval',
          'waiting_input',
          'waiting_agents',
        ].includes(status),
      ),
    ).toMatchObject([
      expect.objectContaining({ id: verifyRunId, reason: 'verify' }),
    ]);
    await f.engine.executeRun(verifyRunId);

    expect((await f.engine.loadTask(f.orgId, task.id)).status).toBe('done');
    expect(verifySessions).toEqual([null]);
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).map(({ kind }) => kind),
    ).toEqual(['created', 'started', 'submitted', 'approved']);
    const taskEvents = await f.engine.loadTaskEvents(f.orgId, task.id);
    expect(taskEvents[2]?.data).toMatchObject({
      summary: 'Documentação atualizada.',
      finalText: 'Trabalho concluído.',
    });
    expect(taskEvents[3]?.data).toMatchObject({
      finalText: 'Tarefa aprovada.',
    });
    const agentMessages = (await f.db.select().from(schema.messages)).filter(
      ({ taskId: messageTaskId, authorKind }) =>
        messageTaskId === task.id && authorKind === 'agent',
    );
    expect(agentMessages).toHaveLength(0);
    const finalSteps = (await f.db.select().from(schema.agentRunSteps)).filter(
      ({ kind, data }) =>
        kind === 'message' &&
        data !== null &&
        typeof data === 'object' &&
        'text' in data,
    );
    expect(finalSteps).toMatchObject([
      { runId: taskRunId, data: { text: 'Trabalho concluído.' } },
      { runId: verifyRunId, data: { text: 'Tarefa aprovada.' } },
    ]);
    expect(
      (f.events as Array<{ type: string }>).some(
        ({ type }) => type === 'run.delta',
      ),
    ).toBe(false);
    const taskSteps = (await f.db.select().from(schema.agentRunSteps)).filter(
      ({ kind }) => kind === 'task',
    );
    expect(taskSteps).toHaveLength(2);
    expect(
      taskSteps.map(({ data }) => (data as { action: string }).action),
    ).toEqual(['complete_task', 'approve_task']);
    expect(
      (await f.db.select().from(schema.agentRunSteps)).some(
        ({ kind }) => kind === 'tool_call' || kind === 'tool_result',
      ),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

it('bloqueia a tarefa quando a execução falha definitivamente', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'error',
        code: 'cli_not_logged_in',
        message: 'Sessão CLI ausente.',
        retryable: false,
      };
    },
  }));
  try {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Executar análise',
      criteria: ['Análise concluída'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await f.engine.executeRun(runId);

    expect((await f.engine.loadRun(runId)).status).toBe('failed');
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: {
        by: 'system',
        code: 'run_failed',
        reason: 'cli_not_logged_in',
      },
    });
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).map(({ kind }) => kind),
    ).toEqual(['created', 'started', 'blocked']);
  } finally {
    await f.close();
  }
});

it('blocks a stale task run with run_failed during recovery', async () => {
  const f = await createEngineFixture();
  try {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Recover stale task',
      criteria: ['Task recovery is safe'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running', heartbeatAt: new Date(0) })
      .where(eq(schema.agentRuns.id, runId));

    expect(await f.engine.recoverStaleRuns(1_000)).toBe(1);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'stale',
    });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: { by: 'system', code: 'run_failed', reason: 'stale' },
    });
  } finally {
    await f.close();
  }
});

it('runs verification with a different agent from the task assignee', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const turnAgents: string[] = [];
  let verifyTurn: BrainTurn | undefined;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      const verify = turn.prompt.includes('Verifique cada critério');
      const agentId = turn.turnCtx?.agentId;
      if (agentId) turnAgents.push(agentId);
      if (verify) verifyTurn = turn;
      const result = verify
        ? await gateway.call(requireTurnCtx(turn), {
            name: 'mcp__yard__approve_task',
            input: { note: 'Independent verification passed.' },
          })
        : await gateway.call(requireTurnCtx(turn), {
            name: 'mcp__yard__complete_task',
            input: {
              summary: 'Implementation complete.',
              evidence: [{ criterionId, text: 'Acceptance criterion met.' }],
            },
          });
      if (result.isError) throw new Error(result.content);
      yield {
        type: 'done',
        text: verify ? 'Verified.' : 'Implemented.',
        sessionId: verify ? 'verifier-session' : 'assignee-session',
      };
    },
  }));
  try {
    const verifierId = newId();
    await f.db.insert(schema.agents).values({
      id: verifierId,
      orgId: f.orgId,
      name: 'Independent reviewer',
      handle: 'independent_reviewer',
      instructions: 'Review the task independently.',
      brain: 'claude_code',
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: verifierId,
    });
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const channelMarker = 'MENSAGEM IRRELEVANTE DO CANAL';
    await insertChannelMessage(
      f,
      channelMarker,
      new Date('2000-01-01T00:00:00.000Z'),
    );
    const verificationTeam = await f.engine.createTeam(f.orgId, {
      name: 'Review Team',
      leaderAgentId: f.yardieId,
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Independent review flow',
      criteria: ['The result meets the criterion'],
      assignee: { kind: 'team', id: verificationTeam.id },
      verifierAgentId: verifierId,
      subtasks: [
        {
          title: 'Child without a delivery',
          assignee: { kind: 'member', id: f.outsiderMemberId },
          criteria: ['Child criterion'],
        },
      ],
    });
    criterionId = task.criteria[0]?.id ?? '';
    const taskRunId = f.queue.jobs[0]?.payload.runId;
    if (!taskRunId) throw new Error('Task run was not queued');
    await f.engine.executeRun(taskRunId);
    const verifyRunId = f.queue.jobs[1]?.payload.runId;
    if (!verifyRunId) throw new Error('Verify run was not queued');
    expect(await f.engine.loadRun(verifyRunId)).toMatchObject({
      agentId: verifierId,
      reason: 'verify',
    });
    const sentMessageId = newId();
    const taskEvents = await f.engine.loadTaskEvents(f.orgId, task.id);
    await f.db.insert(schema.messages).values({
      id: sentMessageId,
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'agent',
      authorAgentId: f.yardieId,
      body: 'Mensagem enviada pelo sistema.',
      hop: 0,
      runId: taskRunId,
      sentByTaskId: task.id,
    });
    await f.db.insert(schema.taskEvents).values({
      id: newId(),
      taskId: task.id,
      orgId: f.orgId,
      seq: taskEvents.length + 1,
      kind: 'message_sent',
      actorAgentId: f.yardieId,
      data: {
        to: '#geral',
        channelId: f.channelId,
        messageId: sentMessageId,
      },
    });
    await f.engine.executeRun(verifyRunId);

    expect(turnAgents).toEqual([f.yardieId, verifierId]);
    expect(verifyTurn).toMatchObject({
      tools: ['Read', 'Glob', 'Grep', 'Bash'],
      verify: true,
    });
    expect(verifyTurn?.verifyRoots).toContain(`tasks/${task.id.slice(0, 12)}`);
    expect(verifyTurn?.verifyRoots).not.toContain(
      `orgs/${f.orgId}/agents/${f.yardieId}`,
    );
    expect(verifyTurn?.addDirs).toContain(
      `orgs/${f.orgId}/teams/${verificationTeam.id}`,
    );
    expect(verifyTurn?.prompt).toContain(
      `orgs/${f.orgId}/teams/${verificationTeam.id}`,
    );
    expect(verifyTurn?.prompt).toContain('Independent review flow');
    expect(verifyTurn?.prompt).toContain(
      'Resumo entregue: Implementation complete.',
    );
    expect(verifyTurn?.prompt).toContain('Acceptance criterion met.');
    expect(verifyTurn?.prompt).toContain(
      'Registros do sistema (confiáveis):\nEnviou para #geral: «Mensagem enviada pelo sistema.»',
    );
    expect(verifyTurn?.prompt).toContain(
      'Critérios sobre mensagens enviadas no chat são verificados pelos "Registros do sistema (confiáveis)"',
    );
    expect(verifyTurn?.prompt).toContain('Child without a delivery');
    expect(verifyTurn?.prompt).toContain('Child criterion');
    expect(verifyTurn?.prompt).toContain('sem entrega');
    expect(verifyTurn?.prompt).toContain(
      'Rode os comandos citados nos critérios',
    );
    expect(verifyTurn?.prompt).not.toContain(channelMarker);
    expect(verifyTurn?.prompt).not.toContain('Contexto recente do canal');
    expect(verifyTurn?.prompt).not.toContain('Agentes neste canal:');
    expect(verifyTurn?.prompt).not.toContain('Responda só à mensagem atual');
    expect(verifyTurn?.systemPrompt).not.toContain('Regras de trabalho:');
    expect((await f.engine.loadTask(f.orgId, task.id)).status).toBe('done');
  } finally {
    await f.close();
  }
});

it('gives team leaders invisible delegation, review, fix, channel, and folder guidance', async () => {
  const turns: BrainTurn[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(turn);
      yield { type: 'done', text: 'Delegated.', sessionId: null };
    },
  }));
  try {
    const team = await f.engine.createTeam(f.orgId, {
      name: 'Dev',
      leaderAgentId: f.yardieId,
    });
    await f.engine.addTeamMember(f.orgId, team.id, f.outsiderAgentId);
    await f.db
      .update(schema.agents)
      .set({ memory: 'Lembrete do agente', tools: ['Read', 'WebSearch'] })
      .where(eq(schema.agents.id, f.yardieId));
    await f.db
      .update(schema.teams)
      .set({ memory: 'Lembrete compartilhado' })
      .where(eq(schema.teams.id, team.id));
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Ship the release kit',
      criteria: ['Release kit is ready'],
      assignee: { kind: 'team', id: team.id },
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Team task run was not queued');

    await f.engine.executeRun(runId);

    expect(turns[0]?.prompt).toContain('Divida o trabalho por arquivo ou área');
    expect(turns[0]?.prompt).toContain('subtarefa de revisão independente');
    expect(turns[0]?.prompt).toContain('subtarefas de correção e nova revisão');
    expect(turns[0]?.prompt).toContain('é scratch');
    expect(turns[0]?.prompt).toContain('send_message');
    expect(turns[0]?.prompt).not.toContain(
      'Ao concluir, avise o canal de origem',
    );
    expect(turns[0]?.systemPrompt).toContain('divida por arquivo ou área');
    expect(turns[0]?.systemPrompt).not.toContain(
      'Ao concluir, avise o canal de origem',
    );
    expect(turns[0]?.cwd).toBe(`orgs/${f.orgId}/teams/${team.id}`);
    expect(turns[0]?.systemPrompt).toContain('Sua memória: Lembrete do agente');
    expect(turns[0]?.systemPrompt).toContain(
      'Memória do time Dev: Lembrete compartilhado',
    );
    expect(turns[0]?.systemPrompt).toContain('use update_memory');
    expect(turns[0]?.systemPrompt).toContain(
      'use update_team_memory e informe o time quando houver mais de uma opção',
    );
    expect(turns[0]?.systemPrompt).toContain(
      'Nunca use arquivos para guardar memória',
    );
    expect(turns[0]?.tools).toEqual(['Read', 'WebSearch']);
    expect(turns[0]?.addDirs).toEqual(
      expect.arrayContaining([
        `orgs/${f.orgId}/workspace`,
        `orgs/${f.orgId}/agents/${f.yardieId}`,
        `orgs/${f.orgId}/teams/${team.id}`,
        `tasks/${task.id.slice(0, 12)}`,
      ]),
    );
  } finally {
    await f.close();
  }
});

it('adds team folder and blocker guidance to member system prompts', async () => {
  const turns: BrainTurn[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(turn);
      yield { type: 'done', text: 'Working.', sessionId: null };
    },
  }));
  try {
    const team = await f.engine.createTeam(f.orgId, {
      name: 'Team tree',
      leaderAgentId: f.yardieId,
    });
    await f.engine.addTeamMember(f.orgId, team.id, f.outsiderAgentId);
    await f.engine.createTask({
      orgId: f.orgId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Team root',
      criteria: ['Done'],
      assignee: { kind: 'team', id: team.id },
      verifierAgentId: f.yardieId,
      subtasks: [
        {
          title: 'Member work',
          assignee: { kind: 'agent', id: f.outsiderAgentId },
          criteria: ['Work'],
        },
      ],
    });
    const memberRunId = f.queue.jobs[1]?.payload.runId;
    if (!memberRunId) throw new Error('Member task run is missing');
    await f.engine.executeRun(memberRunId);
    expect(turns[0]?.systemPrompt).toContain('tasks/<raiz> é scratch');
    expect(turns[0]?.systemPrompt).toContain('Report');
  } finally {
    await f.close();
  }
});

it('includes all non-empty team memories in mention and DM prompts, but not outsiders or verify', async () => {
  const turns: BrainTurn[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      turns.push(turn);
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const zulu = await f.engine.createTeam(f.orgId, {
      name: 'Zulu',
      leaderAgentId: f.yardieId,
    });
    const alpha = await f.engine.createTeam(f.orgId, {
      name: 'Alpha',
      leaderAgentId: f.outsiderAgentId,
    });
    const unrelated = await f.engine.createTeam(f.orgId, {
      name: 'Unrelated',
      leaderAgentId: f.outsiderAgentId,
    });
    await f.engine.addTeamMember(f.orgId, alpha.id, f.yardieId);
    await f.db
      .update(schema.teams)
      .set({ memory: 'Memória Z' })
      .where(eq(schema.teams.id, zulu.id));
    await f.db
      .update(schema.teams)
      .set({ memory: 'Memória A' })
      .where(eq(schema.teams.id, alpha.id));
    await f.db
      .update(schema.teams)
      .set({ memory: 'Segredo externo' })
      .where(eq(schema.teams.id, unrelated.id));

    const mentionRunId = await insertRun(f, '@yardie lembra?', new Date());
    await f.engine.executeRun(mentionRunId);

    const dmChannelId = newId();
    await f.db.insert(schema.channels).values({
      id: dmChannelId,
      orgId: f.orgId,
      name: `dm-${dmChannelId.slice(0, 12)}`,
      kind: 'dm',
      dmKey: `test-${dmChannelId}`,
    });
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: dmChannelId,
      agentId: f.yardieId,
    });
    const dmMessageId = newId();
    const dmRunId = newId();
    await f.db.insert(schema.messages).values({
      id: dmMessageId,
      orgId: f.orgId,
      channelId: dmChannelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: 'lembra?',
      hop: 0,
    });
    await f.db.insert(schema.agentRuns).values({
      id: dmRunId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: dmChannelId,
      triggerMessageId: dmMessageId,
      status: 'queued',
      reason: 'dm',
      hop: 0,
      turnSeq: 1,
      transcript: { version: 1, turns: [] },
    });
    await f.engine.executeRun(dmRunId);

    await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Active team order',
      criteria: ['Done'],
      assignee: { kind: 'team', id: zulu.id },
      verifierAgentId: f.yardieId,
    });
    const teamTaskRunId = f.queue.jobs.at(-1)?.payload.runId;
    if (!teamTaskRunId) throw new Error('Team task run was not queued');
    await f.engine.executeRun(teamTaskRunId);

    const verifyRunId = await insertRun(f, 'verify', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ reason: 'verify' })
      .where(eq(schema.agentRuns.id, verifyRunId));
    await f.engine.executeRun(verifyRunId);

    for (const turn of turns.slice(0, 2)) {
      expect(turn.systemPrompt).toContain('Memória do time Zulu: Memória Z');
      expect(turn.systemPrompt).toContain('Memória do time Alpha: Memória A');
      expect(turn.systemPrompt.indexOf('Memória do time Alpha:')).toBeLessThan(
        turn.systemPrompt.indexOf('Memória do time Zulu:'),
      );
      expect(turn.systemPrompt).not.toContain('Segredo externo');
    }
    const activeTeamPrompt = turns[2]?.systemPrompt ?? '';
    expect(activeTeamPrompt.indexOf('Memória do time Zulu:')).toBeLessThan(
      activeTeamPrompt.indexOf('Memória do time Alpha:'),
    );
    expect(turns[3]?.systemPrompt).not.toContain('Memória do time');
  } finally {
    await f.close();
  }
});

it('bloqueia a tarefa como run_failed quando seu run é cancelado isoladamente', async () => {
  const f = await createEngineFixture();
  try {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Gerar relatório',
      criteria: ['Relatório gerado'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    expect(await f.engine.cancelRun(runId)).toBe(true);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'canceled' });
    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: { by: 'system', code: 'run_failed', reason: 'canceled' },
    });
  } finally {
    await f.close();
  }
});

it('reabre para o responsável após reprovação com sessão e motivo preservados', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const prompts: string[] = [];
  const resumeSessions: Array<string | null> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      resumeSessions.push(turn.resumeSessionId);
      const verify = turn.prompt.includes('Verifique cada critério');
      const action = verify ? 'reject_task' : 'complete_task';
      const input = verify
        ? {
            reason: 'O comando solicitado não foi documentado.',
            failed: [criterionId],
          }
        : {
            summary: 'README atualizado.',
            evidence: [
              { criterionId, text: 'Seção de instalação adicionada.' },
            ],
          };
      await gateway.call(requireTurnCtx(turn), {
        name: `mcp__yard__${action}`,
        input,
      });
      yield {
        type: 'done',
        text: 'Etapa concluída.',
        sessionId: 'assignee-session',
      };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          f.events.push(event);
        },
      },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Completar README',
      criteria: ['Comando de execução documentado'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const firstRunId = f.queue.jobs[0]?.payload.runId;
    if (!firstRunId) throw new Error('Task run was not queued');
    await f.engine.executeRun(firstRunId);
    const verifyRunId = f.queue.jobs[1]?.payload.runId;
    if (!verifyRunId) throw new Error('Verify run was not queued');
    await f.engine.executeRun(verifyRunId);

    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'in_progress',
      attempts: 1,
    });
    const resumedRunId = f.queue.jobs[2]?.payload.runId;
    if (!resumedRunId) throw new Error('Assignee run was not resumed');
    const [resumedRun] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, resumedRunId));
    expect(resumedRun).toMatchObject({
      reason: 'task',
      brainSessionId: 'assignee-session',
    });
    expect(f.queue.jobs[2]).toMatchObject({ priority: 0 });

    await f.engine.executeRun(resumedRunId);
    expect(resumeSessions).toEqual([null, null, 'assignee-session']);
    expect(prompts[2]).toContain(
      `O verificador reprovou: O comando solicitado não foi documentado. Critérios não atendidos: ${criterionId}`,
    );
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).map(({ kind }) => kind),
    ).toEqual([
      'created',
      'started',
      'submitted',
      'rejected',
      'started',
      'submitted',
    ]);
  } finally {
    await f.close();
  }
});

it('bloqueia a tarefa na terceira reprovação sem enfileirar outra tentativa', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      const verify = turn.prompt.includes('Verifique cada critério');
      const action = verify ? 'reject_task' : 'complete_task';
      await gateway.call(requireTurnCtx(turn), {
        name: `mcp__yard__${action}`,
        input: verify
          ? {
              reason: 'O critério ainda não foi comprovado.',
              failed: [criterionId],
            }
          : {
              summary: 'Tentativa registrada.',
              evidence: [{ criterionId, text: 'Evidência enviada.' }],
            },
      });
      yield {
        type: 'done',
        text: 'Tentativa concluída.',
        sessionId: 'assignee-session',
      };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          f.events.push(event);
        },
      },
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Implementar correção',
      criteria: ['A correção passa nos testes'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    let assigneeRunId = f.queue.jobs[0]?.payload.runId;
    if (!assigneeRunId) throw new Error('Task run was not queued');
    for (let attempt = 1; attempt <= 3; attempt++) {
      await f.engine.executeRun(assigneeRunId);
      const verifyRunId = f.queue.jobs.at(-1)?.payload.runId;
      if (!verifyRunId) throw new Error('Verify run was not queued');
      await f.engine.executeRun(verifyRunId);
      if (attempt < 3) {
        const resumedRunId = f.queue.jobs.at(-1)?.payload.runId;
        if (!resumedRunId) throw new Error('Assignee run was not resumed');
        assigneeRunId = resumedRunId;
      }
    }

    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      attempts: 3,
      blocker: { by: 'system', code: 'too_many_rejections' },
    });
    expect(f.queue.jobs).toHaveLength(6);
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).filter(
        ({ kind }) => kind === 'rejected',
      ).length,
    ).toBe(3);
    expect(
      (await f.engine.loadTaskEvents(f.orgId, task.id)).filter(
        ({ kind }) => kind === 'blocked',
      ).length,
    ).toBe(1);
  } finally {
    await f.close();
  }
});

it('lembra uma vez o verificador e bloqueia com no_verdict após novo silêncio', async () => {
  let gateway: ReturnType<typeof createToolGateway>;
  let criterionId = '';
  const verifyPrompts: string[] = [];
  const resumeSessions: Array<string | null> = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      const verify = turn.prompt.includes('Verifique cada critério');
      resumeSessions.push(turn.resumeSessionId);
      if (verify) verifyPrompts.push(turn.prompt);
      if (!verify)
        await gateway.call(requireTurnCtx(turn), {
          name: 'mcp__yard__complete_task',
          input: {
            summary: 'Critérios implementados.',
            evidence: [{ criterionId, text: 'Implementação disponível.' }],
          },
        });
      yield {
        type: 'done',
        text: 'Execução finalizada.',
        sessionId: verify ? 'verify-session' : 'task-session',
      };
    },
  }));
  try {
    gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          f.events.push(event);
        },
      },
    });
    const priorChatRunId = await insertRun(
      f,
      'Earlier chat run',
      new Date('2026-11-16T12:00:00.000Z'),
    );
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'done', brainSessionId: 'chat-session' })
      .where(eq(schema.agentRuns.id, priorChatRunId));
    const [priorChatRun] = await f.db
      .select({ triggerMessageId: schema.agentRuns.triggerMessageId })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, priorChatRunId));
    if (!priorChatRun) throw new Error('Prior chat run was not found');
    await f.db.insert(schema.messages).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'agent',
      authorAgentId: f.yardieId,
      body: 'Earlier chat reply',
      hop: 1,
      runId: priorChatRunId,
      rootMessageId: priorChatRun.triggerMessageId,
      createdAt: new Date('2026-11-16T12:01:00.000Z'),
    });
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Validar implementação',
      criteria: ['Implementação compila'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    criterionId = task.criteria[0]?.id ?? '';
    const taskRunId = f.queue.jobs[0]?.payload.runId;
    if (!taskRunId) throw new Error('Task run was not queued');
    await f.engine.executeRun(taskRunId);
    const verifyRunId = f.queue.jobs[1]?.payload.runId;
    if (!verifyRunId) throw new Error('Verify run was not queued');

    await f.engine.executeRun(verifyRunId);
    expect((await f.engine.loadTask(f.orgId, task.id)).status).toBe(
      'in_review',
    );
    expect((await f.engine.loadRun(verifyRunId)).status).toBe('queued');
    expect(f.queue.jobs[2]).toMatchObject({
      jobKey: `run:${verifyRunId}:2`,
      priority: 0,
    });
    await f.engine.executeRun(verifyRunId);

    expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
      status: 'blocked',
      blocker: { by: 'system', code: 'no_verdict' },
    });
    expect(resumeSessions).toEqual([null, null, 'verify-session']);
    expect(verifyPrompts[1]).toContain(
      'A verificação ainda não tem veredito. Chame `approve_task` se todos os critérios foram atendidos, ou `reject_task` com os critérios que falharam e o motivo.',
    );
  } finally {
    await f.close();
  }
});

it('A5: stay_silent sem texto conclui sem mensagem nem empty_reply', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.call(requireTurnCtx(turn), {
            name: 'stay_silent',
            input: {},
          });
          yield { type: 'done', text: '', sessionId: null };
        },
      }),
      events: { publish() {} },
      gateway: { closeRun: gateway.closeRun },
    });
    const runId = await insertRun(f, 'bom dia', new Date());

    await engine.executeRun(runId);

    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'done',
      errorCode: null,
    });
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(0);
    expect(
      (await f.db.select().from(schema.agentRunSteps)).map((step) => step.kind),
    ).toContain('silent');
  } finally {
    await f.close();
  }
});

it('A5: stay_silent prevalece sobre texto final e não cria mensagem', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.call(requireTurnCtx(turn), {
            name: 'stay_silent',
            input: {},
          });
          yield { type: 'done', text: 'Olá!', sessionId: null };
        },
      }),
      events: { publish() {} },
      gateway: { closeRun: gateway.closeRun },
    });
    const runId = await insertRun(f, 'Oi', new Date());

    await engine.executeRun(runId);

    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'done',
      errorCode: null,
    });
    expect(
      (await f.db.select().from(schema.messages)).find(
        (message) => message.authorKind === 'agent',
      ),
    ).toBeUndefined();
    expect(
      (await f.db.select().from(schema.agentRunSteps)).map((step) => step.kind),
    ).not.toContain('error');
  } finally {
    await f.close();
  }
});

it('A7: silêncio não publica deltas nem grava sessão e retoma a última sessão visível', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const deltas: string[] = [];
    let invocation = 0;
    let nextResumeSession: string | null = null;
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: {
        publish(event) {
          if (event.type === 'run.delta') deltas.push(event.text);
        },
      },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          invocation++;
          if (invocation === 1) {
            yield {
              type: 'done',
              text: 'Resposta anterior',
              sessionId: 'sessao-visivel',
            };
          } else if (invocation === 2) {
            yield { type: 'session', sessionId: 'sessao-silenciosa' };
            yield { type: 'text_delta', text: 'isso não deve aparecer' };
            const ctx = requireTurnCtx(turn);
            await gateway.call(ctx, { name: 'stay_silent', input: {} });
            yield {
              type: 'done',
              text: 'texto descartado',
              sessionId: 'sessao-silenciosa',
            };
          } else {
            nextResumeSession = turn.resumeSessionId;
            yield { type: 'done', text: 'Nova resposta', sessionId: null };
          }
        },
      }),
    });
    const base = Date.UTC(2026, 1, 1);
    const firstRun = await insertRun(f, 'primeiro pedido', new Date(base));
    const silentRun = await insertRun(
      f,
      'conversa paralela',
      new Date(base + 1000),
    );
    const nextRun = await insertRun(f, 'novo pedido', new Date(base + 2000));

    await engine.executeRun(firstRun);
    await engine.executeRun(silentRun);
    await engine.executeRun(nextRun);

    expect(await engine.loadRun(silentRun)).toMatchObject({ status: 'done' });
    expect(
      await f.db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.runId, silentRun)),
    ).toHaveLength(0);
    const [silentRunRow] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, silentRun));
    expect(silentRunRow?.brainSessionId).toBeNull();
    expect(deltas).toEqual([]);
    expect(nextResumeSession as string | null).toBe('sessao-visivel');
  } finally {
    await f.close();
  }
});

it('A11: done com texto vazio exato é empty_reply permanente', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: '', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'empty_reply',
    });
  } finally {
    await f.close();
  }
});

it('R5: trunca respostas longas antes de inserir a mensagem', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: 'x'.repeat(20_500), sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'done' });
    const reply = (await f.db.select().from(schema.messages)).find(
      (message) => message.authorKind === 'agent',
    );
    expect(reply?.body).toHaveLength(20_000);
    expect(reply?.body.endsWith('…[truncado]')).toBe(true);
  } finally {
    await f.close();
  }
});

it('A12: stream sem terminal vira crashed retentável', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'limit', resetsAt: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'queued',
      errorCode: 'crashed',
    });
    const transcript = (await f.db.select().from(schema.agentRuns))[0]
      ?.transcript as { turns: Array<{ events: unknown[] }> };
    expect(transcript.turns[0]?.events).toEqual([
      { type: 'limit', resetsAt: null },
    ]);
  } finally {
    await f.close();
  }
});

it('A12: delta sem evento done não é tratado como resposta completa', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'text_delta', text: 'resposta truncada' };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'queued',
      errorCode: 'crashed',
    });
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A12: exceção do cérebro vira crashed retentável', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'limit', resetsAt: null };
      throw new Error('brain failed');
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'queued',
      errorCode: 'crashed',
    });
  } finally {
    await f.close();
  }
});

it('A10: session_lost retenta sem resumeSessionId', async () => {
  const resumes: Array<string | null> = [];
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      resumes.push(turn.resumeSessionId);
      calls++;
      if (calls === 2)
        yield {
          type: 'error',
          code: 'session_lost',
          message: 'lost',
          retryable: true,
        };
      else
        yield {
          type: 'done',
          text: 'ok',
          sessionId: calls === 1 ? 'old-session' : 'new-session',
        };
    },
  }));
  try {
    const base = Date.UTC(2026, 1, 1);
    const first = await insertRun(f, '@yardie one', new Date(base));
    await f.engine.executeRun(first);
    const second = await insertRun(f, '@yardie two', new Date(base + 1000));
    await f.engine.executeRun(second);
    expect(await f.engine.loadRun(second)).toMatchObject({
      status: 'queued',
      errorCode: 'session_lost',
    });
    await f.engine.executeRun(second);
    expect(resumes).toEqual([null, 'old-session', null]);
  } finally {
    await f.close();
  }
});

it('A10: session_lost permanece aplicado após uma falha retentável diferente', async () => {
  const resumes: Array<string | null> = [];
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      resumes.push(turn.resumeSessionId);
      calls++;
      if (calls === 1) {
        yield { type: 'done', text: 'primeira', sessionId: 'old-session' };
      } else if (calls === 2) {
        yield {
          type: 'error',
          code: 'session_lost',
          message: 'lost',
          retryable: true,
        };
      } else if (calls === 3) {
        yield {
          type: 'error',
          code: 'timeout',
          message: 'timeout',
          retryable: true,
        };
      } else {
        yield { type: 'done', text: 'final', sessionId: 'new-session' };
      }
    },
  }));
  try {
    const base = Date.UTC(2027, 0, 1);
    const first = await insertRun(f, 'primeira', new Date(base));
    await f.engine.executeRun(first);
    const retrying = await insertRun(f, 'retentar', new Date(base + 1000));
    await f.engine.executeRun(retrying);
    await f.engine.executeRun(retrying);
    await f.engine.executeRun(retrying);
    expect(await f.engine.loadRun(retrying)).toMatchObject({
      status: 'done',
      errorCode: null,
    });
    const next = await insertRun(f, 'depois do reparo', new Date(base + 2000));
    await f.engine.executeRun(next);
    expect(resumes).toEqual([null, 'old-session', null, null, 'new-session']);
  } finally {
    await f.close();
  }
});

it('A13: duas chamadas concorrentes fazem exatamente um brain turn', async () => {
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      calls++;
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await Promise.all([f.engine.executeRun(runId), f.engine.executeRun(runId)]);
    expect(calls).toBe(1);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'done' });
  } finally {
    await f.close();
  }
});

it('R7: executeRun não altera execuções done, failed ou canceled', async () => {
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      calls++;
      yield { type: 'done', text: 'não executar', sessionId: null };
    },
  }));
  try {
    const terminalStatuses = ['done', 'failed', 'canceled'] as const;
    const runIds = await Promise.all(
      terminalStatuses.map((_status, index) =>
        insertRun(f, `run-${index}`, new Date(Date.UTC(2027, 0, index + 1))),
      ),
    );
    for (const [index, status] of terminalStatuses.entries()) {
      const runId = runIds[index];
      if (!runId) throw new Error('Run was not created');
      await f.db
        .update(schema.agentRuns)
        .set({
          status,
        })
        .where(eq(schema.agentRuns.id, runId));
    }
    for (const runId of runIds) await f.engine.executeRun(runId);
    expect(calls).toBe(0);
    expect(
      (await f.db.select().from(schema.agentRuns)).map((run) => run.status),
    ).toEqual(['done', 'failed', 'canceled']);
    expect(await f.db.select().from(schema.agentRunSteps)).toHaveLength(0);
    expect(f.events).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('R6: falha ao enfileirar desfaz retry e não publica sua transição', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'error',
        code: 'timeout',
        message: 'retry',
        retryable: true,
      };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    const engine = createEngine({
      db: f.db,
      queue: {
        async enqueue() {
          throw new Error('queue unavailable');
        },
      },
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield {
            type: 'error',
            code: 'timeout',
            message: 'retry',
            retryable: true,
          };
        },
      }),
      events: {
        publish(event) {
          f.events.push(event);
        },
      },
    });
    let rejected = false;
    try {
      await engine.executeRun(runId);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'running' });
    expect(await f.db.select().from(schema.agentRunSteps)).toHaveLength(1);
    expect(
      (f.events as Array<{ type: string }>).filter(
        (event) => event.type === 'run.updated',
      ),
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('A14: stale vence done tardio sem gravar resposta ou passos terminais', async () => {
  let signalStarted: (() => void) | undefined;
  let release: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    signalStarted = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      signalStarted?.();
      await gate;
      yield { type: 'done', text: 'late reply', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    const recentRunId = await insertRun(f, '@yardie recent', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'running', heartbeatAt: new Date() })
      .where(eq(schema.agentRuns.id, recentRunId));
    const running = f.engine.executeRun(runId);
    await started;
    await f.db
      .update(schema.agentRuns)
      .set({ heartbeatAt: new Date(0) })
      .where(eq(schema.agentRuns.id, runId));
    expect(await f.engine.recoverStaleRuns(1000)).toBe(1);
    expect(await f.engine.loadRun(recentRunId)).toMatchObject({
      status: 'running',
    });
    release?.();
    await running;
    expect(await f.engine.loadRun(runId)).toMatchObject({
      status: 'failed',
      errorCode: 'stale',
    });
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(0);
    expect(
      (await f.db.select().from(schema.agentRunSteps)).map((step) => step.kind),
    ).toEqual(['context', 'error']);
    expect(
      (f.events as Array<{ type: string }>).filter(
        (event) => event.type === 'run.updated',
      ),
    ).toHaveLength(2);
  } finally {
    release?.();
    await f.close();
  }
});

it('R4: heartbeat atualiza ao completar 15s e usage preserva partial', async () => {
  const f = await createEngineFixture();
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    let now = Date.UTC(2026, 2, 1);
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      clock: () => new Date(now),
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          now += 15_000;
          yield {
            type: 'usage',
            source: 'api',
            model: 'm',
            inputTokens: 4,
            outputTokens: 2,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            costUsd: 0.01,
            partial: true,
          };
          yield { type: 'limit', resetsAt: '2026-03-01T01:00:00.000Z' };
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    await engine.executeRun(runId);
    expect(
      (await f.db.select().from(schema.agentRuns))[0]?.heartbeatAt?.getTime(),
    ).toBeGreaterThanOrEqual(now);
    expect((await f.db.select().from(schema.usageRecords))[0]?.partial).toBe(
      true,
    );
  } finally {
    await f.close();
  }
});

it('A16/R9: transcript preserva turnos e seq não abre buracos nas tentativas', async () => {
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      calls++;
      yield { type: 'text_delta', text: 'parcial' };
      if (calls === 1) {
        yield { type: 'limit', resetsAt: null };
        yield {
          type: 'error',
          code: 'timeout',
          message: 'retry',
          retryable: true,
        };
      } else yield { type: 'done', text: 'completo', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    const first = structuredClone(
      (await f.db.select().from(schema.agentRuns))[0]?.transcript,
    );
    await f.engine.executeRun(runId);
    const finalTranscript = (await f.db.select().from(schema.agentRuns))[0]
      ?.transcript as {
      turns: Array<{ attempt: number; events: Array<{ type: string }> }>;
    };
    expect(finalTranscript.turns.map((turn) => turn.attempt)).toEqual([1, 2]);
    const firstTurn = (
      first as
        | { turns: Array<{ attempt: number; events: Array<{ type: string }> }> }
        | undefined
    )?.turns[0];
    expect(finalTranscript.turns[0]).toEqual(firstTurn);
    expect(
      finalTranscript.turns
        .flatMap((turn) => turn.events)
        .some((event) => event.type === 'text_delta'),
    ).toBe(false);
    expect(finalTranscript.turns[0]?.events.map((event) => event.type)).toEqual(
      ['limit', 'error'],
    );
    expect(
      (
        await f.db
          .select()
          .from(schema.agentRunSteps)
          .orderBy(schema.agentRunSteps.seq)
      ).map((step) => step.seq),
    ).toEqual([1, 2, 3, 4, 5]);
  } finally {
    await f.close();
  }
});

it('R5: uso faz rollback junto com CAS quando a mensagem final falha', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'usage',
        source: 'api',
        model: 'm',
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costUsd: 0.01,
        partial: true,
      };
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.db.$client.exec(
      `CREATE FUNCTION reject_agent_message() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'message rejected'; END; $$ LANGUAGE plpgsql; CREATE TRIGGER reject_agent_message BEFORE INSERT ON messages FOR EACH ROW WHEN (NEW.author_kind = 'agent') EXECUTE FUNCTION reject_agent_message();`,
    );
    await f.engine.executeRun(runId).catch(() => undefined);
    expect(await f.db.select().from(schema.usageRecords)).toHaveLength(0);
    expect(await f.engine.loadRun(runId)).toMatchObject({ status: 'running' });
  } finally {
    await f.close();
  }
});

it('A1: resposta do agente que menciona handle não cria handoff', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield { type: 'done', text: 'Oi @agente_de_fora', sessionId: null };
    },
  }));
  try {
    await f.db.insert(schema.channelMembers).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      agentId: f.outsiderAgentId,
    });
    await f.db.insert(schema.messages).values({
      id: newId(),
      orgId: f.orgId,
      channelId: f.channelId,
      authorKind: 'member',
      authorMemberId: f.memberId,
      body: '@yardie',
      hop: 0,
    });
    const trigger = (await f.db.select().from(schema.messages))[0];
    if (!trigger) throw new Error('Trigger message was not created');
    const runId = newId();
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: trigger.id,
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
    });
    await f.engine.executeRun(runId);
    expect(await f.db.select().from(schema.agentRuns)).toHaveLength(1);
    const reply = await f.db
      .select()
      .from(schema.messages)
      .then((rows) => rows.find((row) => row.authorKind === 'agent'));
    if (!reply) throw new Error('Agent reply was not created');
    expect(reply.body).toContain('@agente_de_fora');
    expect(reply.rootMessageId).toBe(trigger.id);
    expect(await f.engine.loadMessage(reply.id)).toMatchObject({
      author: { kind: 'agent', handle: 'yardie' },
    });
    expect(reply.body).toBe('Oi @agente_de_fora');
  } finally {
    await f.close();
  }
});

it('A4: resposta que menciona o próprio agente não cria handoff', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'done',
        text: 'Vou continuar eu mesmo, @yardie.',
        sessionId: null,
      };
    },
  }));
  try {
    const runId = await insertRun(f, 'Ajude com esta tarefa', new Date());

    await f.engine.executeRun(runId);

    expect(await f.db.select().from(schema.agentRuns)).toMatchObject([
      { id: runId, agentId: f.yardieId, status: 'done' },
    ]);
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('R11: loadMessage e loadRun montam DTOs do contrato', async () => {
  const f = await createEngineFixture();
  try {
    const messageId = newId();
    const runId = newId();
    await f.db.insert(schema.messages).values([
      {
        id: messageId,
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'member',
        authorMemberId: f.memberId,
        body: 'hello',
        hop: 0,
        clientId: 'client',
      },
      {
        id: newId(),
        orgId: f.orgId,
        channelId: f.channelId,
        authorKind: 'system',
        body: 'system notice',
        hop: 0,
      },
    ]);
    await f.db.insert(schema.agentRuns).values({
      id: runId,
      orgId: f.orgId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: messageId,
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      startedAt: new Date('2026-01-01T00:00:01.000Z'),
      heartbeatAt: new Date('2026-01-01T00:00:02.000Z'),
      finishedAt: new Date('2026-01-01T00:00:03.000Z'),
    });
    expect(await f.engine.loadMessage(messageId)).toMatchObject({
      id: messageId,
      channelId: f.channelId,
      body: 'hello',
      hop: 0,
      clientId: 'client',
      rootMessageId: null,
      author: { kind: 'member', id: f.memberId, name: 'Member' },
      runId: null,
    });
    const system = (await f.db.select().from(schema.messages)).find(
      (row) => row.authorKind === 'system',
    );
    if (!system) throw new Error('System message was not created');
    expect(await f.engine.loadMessage(system.id)).toMatchObject({
      author: { kind: 'system' },
      body: 'system notice',
    });
    expect(await f.engine.loadRun(runId)).toEqual({
      id: runId,
      agentId: f.yardieId,
      channelId: f.channelId,
      triggerMessageId: messageId,
      status: 'queued',
      errorCode: null,
      reason: 'mention',
      taskId: null,
      parentRunId: null,
      task: null,
      startedByMemberId: f.memberId,
      updatedAt: '2026-01-01T00:00:03.000Z',
    });
  } finally {
    await f.close();
  }
});

it('A1: grava tool_call/tool_result na ordem e publica run.step', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'tool_call',
        toolUseId: 'tool-1',
        name: 'Bash',
        input: { command: 'ls -la' },
        origin: 'cli',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'tool-1',
        ok: true,
        output: 'arquivos\nmais',
      };
      yield { type: 'done', text: 'feito', sessionId: 'session-1' };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .orderBy(schema.agentRunSteps.seq);
    expect(steps.map((step) => step.kind)).toEqual([
      'context',
      'tool_call',
      'tool_result',
      'model_call',
      'message',
    ]);
    const publishedSteps = (
      f.events as Array<{ type: string; step?: Record<string, unknown> }>
    ).filter((event) => event.type === 'run.step');
    expect(publishedSteps).toHaveLength(2);
    expect(publishedSteps[0]?.step).toMatchObject({
      runId,
      channelId: f.channelId,
      toolUseId: 'tool-1',
      kind: 'tool_call',
      summary: 'Bash: ls -la',
    });
    expect(publishedSteps[1]?.step).toMatchObject({
      toolUseId: 'tool-1',
      kind: 'tool_result',
      ok: true,
      summary: 'arquivos',
    });
    expect(steps[1]?.data).toMatchObject({
      toolUseId: 'tool-1',
      name: 'Bash',
      origin: 'cli',
    });
  } finally {
    await f.close();
  }
});

it('A1: esconde chamadas MCP de delegate e stay_silent com resultado pareado', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'tool_call',
        toolUseId: 'delegate-use',
        name: 'mcp__yard__delegate',
        input: { agent: 'revisor', task: 'Revise o diff.' },
        origin: 'native',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'delegate-use',
        ok: true,
        output: 'Delegado a @revisor.',
      };
      yield {
        type: 'tool_call',
        toolUseId: 'silent-use',
        name: 'mcp__yard__stay_silent',
        input: {},
        origin: 'native',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'silent-use',
        ok: true,
        output: 'Silêncio registrado.',
      };
      yield { type: 'done', text: '', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.runId, runId));
    expect(
      steps.filter((step) => ['tool_call', 'tool_result'].includes(step.kind)),
    ).toEqual([]);
    expect(
      (f.events as Array<{ type: string }>).filter(
        (event) => event.type === 'run.step',
      ),
    ).toEqual([]);
  } finally {
    await f.close();
  }
});

it('mantém visível o erro de send_message e oculta o envio bem-sucedido', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'tool_call',
        toolUseId: 'failed-send',
        name: 'mcp__yard__send_message',
        input: { to: '@missing', text: 'Mensagem.' },
        origin: 'native',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'failed-send',
        ok: false,
        output: 'Destino inválido: use #canal, @agente ou @pessoa.',
      };
      yield {
        type: 'tool_call',
        toolUseId: 'successful-send',
        name: 'mcp__yard__send_message',
        input: { to: '#geral', text: 'Mensagem.' },
        origin: 'native',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'successful-send',
        ok: true,
        output: 'Enviado para #geral.',
      };
      yield { type: 'done', text: 'feito', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.runId, runId))
      .orderBy(schema.agentRunSteps.seq);
    const toolSteps = steps.filter(
      (step) => step.kind === 'tool_call' || step.kind === 'tool_result',
    );
    expect(toolSteps.map((step) => step.kind)).toEqual([
      'tool_call',
      'tool_result',
    ]);
    expect(toolSteps[0]?.data).toMatchObject({
      name: 'mcp__yard__send_message',
      toolUseId: 'failed-send',
    });
    expect(toolSteps[1]?.data).toMatchObject({
      ok: false,
      output: 'Destino inválido: use #canal, @agente ou @pessoa.',
    });
    const publishedSteps = (
      f.events as Array<{ type: string; step?: Record<string, unknown> }>
    )
      .filter((event) => event.type === 'run.step')
      .map((event) => event.step);
    expect(publishedSteps).toMatchObject([
      { toolUseId: 'failed-send', kind: 'tool_call' },
      {
        toolUseId: 'failed-send',
        kind: 'tool_result',
        ok: false,
        summary: 'Destino inválido: use #canal, @agente ou @pessoa.',
      },
    ]);
  } finally {
    await f.close();
  }
});

it('A2: pendência sem texto aguarda aprovação sem empty_reply', async () => {
  const f = await createEngineFixture();
  try {
    const events: unknown[] = [];
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          events.push(event);
        },
      },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          events.push(event);
        },
      },
      gateway,
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.permission(requireTurnCtx(turn), {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield { type: 'done', text: '', sessionId: 'session-1' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_approval',
      errorCode: null,
    });
    expect(await f.db.select().from(schema.approvals)).toHaveLength(1);
    expect(
      (await f.db.select().from(schema.messages)).filter(
        (message) => message.authorKind === 'agent',
      ),
    ).toHaveLength(0);
    expect(f.queue.jobs).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('mantém em privado o texto de espera de task com aprovação pendente', async () => {
  const f = await createEngineFixture();
  try {
    const events: unknown[] = [];
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          events.push(event);
        },
      },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      events: {
        publish(event) {
          events.push(event);
        },
      },
      gateway,
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.permission(requireTurnCtx(turn), {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield {
            type: 'done',
            text: 'Aguardando aprovação.',
            sessionId: null,
          };
        },
      }),
    });
    const task = await engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Read protected file',
      criteria: ['Review the protected file'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId;
    if (!runId) throw new Error('Task run was not queued');

    await engine.executeRun(runId);

    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_approval',
      errorCode: null,
    });
    expect(await f.db.select().from(schema.approvals)).toHaveLength(1);
    expect(
      (await f.db.select().from(schema.messages)).filter(
        ({ authorKind }) => authorKind === 'agent',
      ),
    ).toHaveLength(0);
    expect(
      (await engine.loadTaskEvents(f.orgId, task.id)).at(-1),
    ).toMatchObject({
      kind: 'run_summary',
      data: {
        summary: 'Aguardando aprovação.',
        reason: 'task',
        runId,
        throughSeq: expect.any(Number),
      },
    });
    expect(
      (events as Array<{ type: string }>).some(
        ({ type }) => type === 'run.delta',
      ),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

it('A3: decisão retoma com resultado, sessão da execução e delivered_at', async () => {
  const turns: Array<{
    prompt: string;
    resumeSessionId: string | null;
    toolToken: string;
    turnCtx: { turnSeq: number };
  }> = [];
  let calls = 0;
  const f = await createEngineFixture();
  try {
    let runId = '';
    const transitions: Array<{ status: string; updatedAt: string }> = [];
    const observeRun = async () => {
      if (!runId) return;
      transitions.push(await f.engine.loadRun(runId));
    };
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        async publish(event) {
          if (event.type === 'run.updated') await observeRun();
        },
      },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: {
        async publish(event) {
          if (event.type === 'run.updated') await observeRun();
        },
      },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          turns.push({
            prompt: turn.prompt,
            resumeSessionId: turn.resumeSessionId,
            toolToken: turn.toolToken,
            turnCtx: requireTurnCtx(turn),
          });
          calls++;
          if (calls === 1) {
            await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/hosts' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            yield { type: 'done', text: '', sessionId: 'run-session' };
          } else {
            const permission = await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/hosts' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            expect(permission.behavior).toBe('allow');
            yield { type: 'done', text: 'feito', sessionId: 'run-session' };
          }
        },
      }),
    });
    runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    const [approval] = await f.db.select().from(schema.approvals);
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: requireRow(approval).id,
      memberId: f.memberId,
      decision: 'approve',
    });
    await engine.executeRun(runId);
    expect(transitions.map(({ status }) => status)).toEqual([
      'running',
      'waiting_approval',
      'queued',
      'running',
      'done',
    ]);
    for (let index = 1; index < transitions.length; index++) {
      const previous = transitions[index - 1];
      const current = transitions[index];
      if (!previous || !current) throw new Error('Missing run transition');
      expect(new Date(current.updatedAt).getTime()).toBeGreaterThan(
        new Date(previous.updatedAt).getTime(),
      );
    }
    expect(turns[1]).toMatchObject({
      prompt: expect.stringContaining(
        'Aprovado por Member: Acessar fora da pasta: /etc/hosts. Pode executar agora.',
      ),
      resumeSessionId: 'run-session',
      turnCtx: { turnSeq: 2 },
    });
    expect(turns[1]?.toolToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      (await f.db.select().from(schema.approvals))[0]?.deliveredAt,
    ).toBeInstanceOf(Date);
    const contextSteps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.kind, 'context'));
    expect(contextSteps[1]?.data).toMatchObject({
      resumedWith: 1,
      resumedSession: true,
    });
  } finally {
    await f.close();
  }
});

it('A4: decisão durante running enfileira retomada no fim do turno', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompts.push(turn.prompt);
          const result = await gateway.permission(requireTurnCtx(turn), {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          const [approval] = await f.db.select().from(schema.approvals);
          await gateway.decideApproval({
            orgId: f.orgId,
            approvalId: requireRow(approval).id,
            memberId: f.memberId,
            decision: 'deny',
          });
          expect(result.behavior).toBe('deny');
          yield { type: 'done', text: 'Decisão recebida.', sessionId: 's1' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'queued' });
    expect(
      (await f.db.select().from(schema.messages)).find(
        (message) => message.authorKind === 'agent',
      ),
    ).toMatchObject({ body: 'Decisão recebida.', runId });
    expect(f.queue.jobs[0]).toMatchObject({ jobKey: `run:${runId}:2` });
    await engine.executeRun(runId);
    expect(prompts[1]).toContain('Negado por Member:');
  } finally {
    await f.close();
  }
});

it('passo 9 re-review: rejected add_rule approval is delivered to the agent', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompts.push(turn.prompt);
          if (prompts.length === 1) {
            const result = await gateway.call(requireTurnCtx(turn), {
              name: 'add_rule',
              input: { text: 'Keep private data private.' },
            });
            expect(result.isError).toBe(false);
          }
          yield { type: 'done', text: 'Received.', sessionId: 's1' };
        },
      }),
    });
    const runId = await insertRun(f, 'Please remember this', new Date());
    await engine.executeRun(runId);
    const [approval] = await f.db
      .select()
      .from(schema.approvals)
      .where(eq(schema.approvals.runId, runId));
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: requireRow(approval).id,
      memberId: f.memberId,
      decision: 'deny',
    });
    await engine.executeRun(runId);
    expect(prompts[1]).toContain('Regra rejeitada por Member:');
    expect(prompts[1]).toContain('Keep private data private.');
    expect(await f.db.select().from(schema.agentRules)).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it('A5: só retoma quando aprovação e pergunta forem resolvidas', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompts.push(turn.prompt);
          if (prompts.length === 1) {
            await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/hosts' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            await gateway.call(requireTurnCtx(turn), {
              name: 'ask_user',
              input: { question: 'Qual formato?' },
            });
            yield { type: 'done', text: '', sessionId: 's1' };
          } else yield { type: 'done', text: 'pronto', sessionId: 's1' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_approval',
    });
    const [approval] = await f.db.select().from(schema.approvals);
    const [question] = await f.db.select().from(schema.agentQuestions);
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: requireRow(approval).id,
      memberId: f.memberId,
      decision: 'approve',
    });
    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_input',
    });
    expect(f.queue.jobs).toHaveLength(0);
    await gateway.answerQuestion({
      orgId: f.orgId,
      questionId: requireRow(question).id,
      memberId: f.memberId,
      answer: 'JSON',
    });
    await engine.executeRun(runId);
    expect(f.queue.jobs).toHaveLength(1);
    expect(prompts[1]).toContain('Aprovado por Member:');
    expect(prompts[1]).toContain(
      'Resposta de Member à pergunta "Qual formato?": JSON',
    );
  } finally {
    await f.close();
  }
});

it('A6: três retomadas usam turn_seq único sem consumir attempts', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    let turn = 0;
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(brainTurn) {
          turn++;
          const paths = ['/etc/hosts', '/etc/passwd', '/etc/group'];
          const path = paths[Math.min(turn - 1, paths.length - 1)];
          if (!path) throw new Error('Missing test tool path');
          await gateway.permission(requireTurnCtx(brainTurn), {
            tool: 'Read',
            input: { file_path: path },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield {
            type: 'done',
            text: turn === 4 ? 'acabou' : '',
            sessionId: 'session',
          };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    for (let resume = 0; resume < 3; resume++) {
      const [approval] = await f.db
        .select()
        .from(schema.approvals)
        .where(eq(schema.approvals.status, 'pending'));
      await gateway.decideApproval({
        orgId: f.orgId,
        approvalId: requireRow(approval).id,
        memberId: f.memberId,
        decision: 'approve',
      });
      await engine.executeRun(runId);
    }
    expect(f.queue.jobs.map((job) => job.jobKey)).toEqual(
      [2, 3, 4].map((seq) => `run:${runId}:${seq}`),
    );
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    expect(run).toMatchObject({ status: 'done', turnSeq: 4, attempts: 0 });
  } finally {
    await f.close();
  }
});

it('A7: falha final expira pendências via closeRun', async () => {
  const f = await createEngineFixture();
  try {
    const observedAfterCommit: Array<{
      runStatus: string;
      approvalStatus: string;
    }> = [];
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: {
        async publish(event) {
          if (
            event.type !== 'approval.updated' ||
            event.approval.status !== 'expired'
          )
            return;
          const [run] = await f.db.select().from(schema.agentRuns);
          observedAfterCommit.push({
            runStatus: run?.status ?? 'missing',
            approvalStatus: event.approval.status,
          });
        },
      },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.permission(requireTurnCtx(turn), {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield {
            type: 'error',
            code: 'cli_not_logged_in',
            message: 'login',
            retryable: false,
          };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'failed' });
    expect((await f.db.select().from(schema.approvals))[0]?.status).toBe(
      'expired',
    );
    expect(observedAfterCommit).toEqual([
      { runStatus: 'failed', approvalStatus: 'expired' },
    ]);
  } finally {
    await f.close();
  }
});

it('R4: session_lost reconstrói contexto e reapresenta resultados', async () => {
  const turns: Array<{ prompt: string; resumeSessionId: string | null }> = [];
  let calls = 0;
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          calls++;
          turns.push({
            prompt: turn.prompt,
            resumeSessionId: turn.resumeSessionId,
          });
          if (calls === 1) {
            await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/hosts' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            yield { type: 'done', text: '', sessionId: 'lost-session' };
          } else if (calls === 2)
            yield {
              type: 'error',
              code: 'session_lost',
              message: 'lost',
              retryable: true,
            };
          else yield { type: 'done', text: 'final', sessionId: 'new-session' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    const [approval] = await f.db.select().from(schema.approvals);
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: requireRow(approval).id,
      memberId: f.memberId,
      decision: 'approve',
    });
    await engine.executeRun(runId);
    expect(
      (await f.db.select().from(schema.approvals))[0]?.deliveredAt,
    ).toBeNull();
    await engine.executeRun(runId);
    expect(turns[2]?.resumeSessionId).toBeNull();
    expect(turns[2]?.prompt).toContain('Responda agora a Member: @yardie');
    expect(turns[2]?.prompt).toContain('Aprovado por Member:');
  } finally {
    await f.close();
  }
});

it('R6: cancelRun expira pendências antes de publicar após o commit', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.permission(requireTurnCtx(turn), {
            tool: 'Read',
            input: { file_path: '/etc/hosts' },
            workdir: '/work/agent',
            home: '/home/runner',
          });
          yield { type: 'done', text: '', sessionId: null };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.cancelRun(runId)).toBe(true);
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'canceled' });
    expect((await f.db.select().from(schema.approvals))[0]?.status).toBe(
      'expired',
    );
    expect(await engine.cancelRun(runId)).toBe(false);
  } finally {
    await f.close();
  }
});

it('R1: retryable comum após turn_seq > 1 reconstrói contexto e retoma sessão', async () => {
  const turns: Array<{ prompt: string; resumeSessionId: string | null }> = [];
  let calls = 0;
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      calls++;
      turns.push({
        prompt: turn.prompt,
        resumeSessionId: turn.resumeSessionId,
      });
      if (calls === 1) {
        yield { type: 'session', sessionId: 'session-own' };
        yield {
          type: 'error',
          code: 'timeout',
          message: 'timeout',
          retryable: true,
        };
      } else yield { type: 'done', text: 'ok', sessionId: 'session-own' };
    },
  }));
  try {
    const runId = await insertRun(f, 'gatilho', new Date());
    await f.engine.executeRun(runId);
    await f.engine.executeRun(runId);
    expect(turns[1]).toMatchObject({
      prompt: expect.stringContaining('Responda agora a Member: gatilho'),
      resumeSessionId: 'session-own',
    });
  } finally {
    await f.close();
  }
});

it('R2: retryable após entrega reenvia resultado entregue junto a nova decisão', async () => {
  const prompts: string[] = [];
  let calls = 0;
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          calls++;
          prompts.push(turn.prompt);
          if (calls === 1) {
            await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/hosts' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            yield { type: 'done', text: '', sessionId: 'session' };
          } else if (calls === 2) {
            await gateway.permission(requireTurnCtx(turn), {
              tool: 'Read',
              input: { file_path: '/etc/passwd' },
              workdir: '/work/agent',
              home: '/home/runner',
            });
            const [approval] = await f.db
              .select()
              .from(schema.approvals)
              .where(eq(schema.approvals.status, 'pending'));
            await gateway.decideApproval({
              orgId: f.orgId,
              approvalId: requireRow(approval).id,
              memberId: f.memberId,
              decision: 'deny',
            });
            yield {
              type: 'error',
              code: 'timeout',
              message: 'timeout',
              retryable: true,
            };
          } else yield { type: 'done', text: 'ok', sessionId: 'session' };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    const [initialApproval] = await f.db.select().from(schema.approvals);
    await gateway.decideApproval({
      orgId: f.orgId,
      approvalId: requireRow(initialApproval).id,
      memberId: f.memberId,
      decision: 'approve',
    });
    await engine.executeRun(runId);
    await engine.executeRun(runId);
    expect(prompts[2]).toContain(
      'Aprovado por Member: Acessar fora da pasta: /etc/hosts. Pode executar agora.',
    );
    expect(prompts[2]).toContain(
      'Negado por Member: Acessar fora da pasta: /etc/passwd.',
    );
    expect(prompts[2]?.indexOf('/etc/hosts')).toBeLessThan(
      prompts[2]?.indexOf('/etc/passwd') ?? -1,
    );
  } finally {
    await f.close();
  }
});

it('R6: pergunta sozinha aguarda input e preserva resposta com runId', async () => {
  const f = await createEngineFixture();
  try {
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          await gateway.call(requireTurnCtx(turn), {
            name: 'ask_user',
            input: { question: 'Qual formato?' },
          });
          yield {
            type: 'done',
            text: 'Preciso da sua resposta.',
            sessionId: 's1',
          };
        },
      }),
    });
    const runId = await insertRun(f, '@yardie', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_input',
      errorCode: null,
    });
    expect(
      (await f.db.select().from(schema.messages)).find(
        (message) => message.authorKind === 'agent',
      ),
    ).toMatchObject({ body: 'Preciso da sua resposta.', runId });
  } finally {
    await f.close();
  }
});

it('R6: tool steps truncam 4.000/200 e preservam origin native', async () => {
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run() {
      yield {
        type: 'tool_call',
        toolUseId: 'native-1',
        name: 'ask_user',
        input: { question: 'q'.repeat(5000) },
        origin: 'native',
      };
      yield {
        type: 'tool_result',
        toolUseId: 'native-1',
        ok: true,
        output: `${'r'.repeat(5000)}\nsegunda linha`,
      };
      yield { type: 'done', text: 'feito', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.engine.executeRun(runId);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.runId, runId));
    const call = steps.find((step) => step.kind === 'tool_call');
    const result = steps.find((step) => step.kind === 'tool_result');
    if (!call || !result) throw new Error('Tool steps were not persisted');
    expect(call.data).toMatchObject({ origin: 'native' });
    expect(Array.from((call.data as { input: string }).input).length).toBe(
      4000,
    );
    expect(Array.from((result.data as { output: string }).output).length).toBe(
      4000,
    );
    const emitted = (
      f.events as Array<{
        type: string;
        step?: { kind: string; summary: string };
      }>
    ).filter((event) => event.type === 'run.step');
    expect(
      emitted.map((event) => Array.from(event.step?.summary ?? '').length),
    ).toEqual([200, 200]);
  } finally {
    await f.close();
  }
});

it('R6: recoverStaleRuns ignora execuções waiting_*', async () => {
  const f = await createEngineFixture();
  try {
    const approvalRun = await insertRun(f, 'waiting approval', new Date());
    const inputRun = await insertRun(f, 'waiting input', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_approval', heartbeatAt: new Date(0) })
      .where(eq(schema.agentRuns.id, approvalRun));
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'waiting_input', heartbeatAt: new Date(0) })
      .where(eq(schema.agentRuns.id, inputRun));
    expect(await f.engine.recoverStaleRuns(1)).toBe(0);
    expect(await f.engine.loadRun(approvalRun)).toMatchObject({
      status: 'waiting_approval',
    });
    expect(await f.engine.loadRun(inputRun)).toMatchObject({
      status: 'waiting_input',
    });
  } finally {
    await f.close();
  }
});

it('R6: entregas mistas ordenam por created_at e id determinístico', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield { type: 'done', text: 'ok', sessionId: null };
    },
  }));
  try {
    const runId = await insertRun(f, '@yardie', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ turnSeq: 2 })
      .where(eq(schema.agentRuns.id, runId));
    const base = Date.UTC(2026, 1, 1);
    const approval = (
      id: string,
      title: string,
      status: string,
      createdAt: Date,
    ) => ({
      id,
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      channelId: f.channelId,
      toolName: 'Read',
      input: {},
      actionHash: id,
      title,
      detail: title,
      status,
      decidedByMemberId: f.memberId,
      expiresAt: new Date(base + 86_400_000),
      createdAt,
    });
    await f.db
      .insert(schema.approvals)
      .values([
        approval('z-tie', 'desempate z', 'denied', new Date(base)),
        approval('a-tie', 'desempate a', 'approved', new Date(base)),
        approval('d-expired', 'expirado', 'expired', new Date(base + 3000)),
        approval('b-denied', 'negado', 'denied', new Date(base + 1000)),
      ]);
    await f.db.insert(schema.agentQuestions).values({
      id: 'c-answered',
      orgId: f.orgId,
      runId,
      agentId: f.yardieId,
      channelId: f.channelId,
      askedMemberId: f.memberId,
      question: 'pergunta',
      options: [],
      status: 'answered',
      answer: 'respondido',
      answeredByMemberId: f.memberId,
      expiresAt: new Date(base + 86_400_000),
      createdAt: new Date(base + 2000),
    });
    await f.engine.executeRun(runId);
    expect(prompts[0]).toContain(
      [
        'Aprovado por Member: desempate a. Pode executar agora.',
        'Negado por Member: desempate z. Não execute; siga sem isso ou proponha alternativa.',
        'Negado por Member: negado. Não execute; siga sem isso ou proponha alternativa.',
        'Resposta de Member à pergunta "pergunta": respondido',
        'Pedido de aprovação expirou: expirado.',
      ].join('\n'),
    );
  } finally {
    await f.close();
  }
});

it('rev 9: request_human_help leva a execução a waiting_human e resolved retoma com a linha do sistema', async () => {
  const f = await createEngineFixture();
  try {
    await f.db
      .update(schema.agents)
      .set({ browserEnabled: true })
      .where(eq(schema.agents.id, f.yardieId));
    const gateway = createToolGateway({
      db: f.db,
      queue: f.queue,
      events: { publish() {} },
    });
    const prompts: string[] = [];
    let turns = 0;
    const engine = createEngine({
      db: f.db,
      queue: f.queue,
      gateway,
      events: { publish() {} },
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          turns++;
          prompts.push(turn.prompt);
          if (turns === 1) {
            const ctx = requireTurnCtx(turn);
            await gateway.call(ctx, {
              name: 'request_human_help',
              input: { motivo: 'captcha no login' },
            });
            yield { type: 'done', text: '', sessionId: 's1' };
          } else yield { type: 'done', text: 'pronto', sessionId: 's1' };
        },
      }),
    });
    const runId = await insertRun(f, 'Entre no site.', new Date());
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({
      status: 'waiting_human',
    });
    await gateway.resolveHelp({ orgId: f.orgId, runId, outcome: 'resolved' });
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'queued' });
    await engine.executeRun(runId);
    expect(await engine.loadRun(runId)).toMatchObject({ status: 'done' });
    expect(prompts[1]).toContain('A pessoa devolveu o controle.');
  } finally {
    await f.close();
  }
});

it('regras de trabalho: bloqueio do sandbox se prova rodando, sem pedir terminal à pessoa', () => {
  expect(WORK_RULES).toContain('dangerouslyDisableSandbox: true');
  expect(WORK_RULES).toContain('Nunca afirme que o sandbox bloqueou');
  expect(WORK_RULES).toContain(
    'não peça para a pessoa rodar comandos no terminal',
  );
  expect(WORK_RULES).toContain('Nunca abra um site diferente do pedido');
});

it('sandbox: resposta que afirma bloqueio sem Bash é refeita uma vez com aviso', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text:
          prompts.length === 1
            ? 'O sandbox bloqueia abrir links daqui. Rode no seu terminal: open https://g1.globo.com'
            : 'Pedi autorização para abrir o g1.',
        sessionId: 'session-a',
      };
    },
  }));
  try {
    const run = await insertRun(f, 'abre o g1', new Date(Date.UTC(2027, 0, 1)));
    await f.engine.executeRun(run);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(SANDBOX_NUDGE);
  } finally {
    await f.close();
  }
});

it('sandbox: A3 da spec 04, segunda afirmação de bloqueio após o aviso não gera terceiro turno', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'done',
        text: 'O sandbox bloqueia abrir links daqui. Rode no seu terminal: open https://g1.globo.com',
        sessionId: 'session-a',
      };
    },
  }));
  try {
    const run = await insertRun(f, 'abre o g1', new Date(Date.UTC(2027, 0, 1)));
    await f.engine.executeRun(run);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(SANDBOX_NUDGE);
  } finally {
    await f.close();
  }
});

it('sandbox: sem nova chamada de Bash não repete quando já houve Bash no turno', async () => {
  const prompts: string[] = [];
  const f = await createEngineFixture(() => ({
    kind: 'claude_code',
    async *run(turn) {
      prompts.push(turn.prompt);
      yield {
        type: 'tool_call',
        toolUseId: 'tu-1',
        name: 'Bash',
        input: { command: 'open https://g1.globo.com' },
      } as never;
      yield {
        type: 'done',
        text: 'O sandbox bloqueou o open; rode no seu terminal.',
        sessionId: 'session-a',
      };
    },
  }));
  try {
    const run = await insertRun(f, 'abre o g1', new Date(Date.UTC(2027, 0, 1)));
    await f.engine.executeRun(run);
    expect(prompts).toHaveLength(1);
  } finally {
    await f.close();
  }
});

it('sandbox: detecta afirmações de bloqueio e instruções de terminal', () => {
  expect(claimsSandboxBlock('O sandbox bloqueia abrir links.')).toBe(true);
  expect(claimsSandboxBlock('Rode no seu terminal: open x')).toBe(true);
  expect(claimsSandboxBlock('Abri o g1 para você.')).toBe(false);
  expect(claimsSandboxBlock('Terminal de vendas fechou o mês.')).toBe(false);
});

it('A5 (fatia 2): o bloco de objetivos mostra id e progresso e pede update_goal', async () => {
  const f = await createEngineFixture();
  try {
    const prompts: string[] = [];
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run(turn) {
          prompts.push(turn.systemPrompt);
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const goalId = newId();
    await f.db.insert(schema.agentGoals).values({
      id: goalId,
      orgId: f.orgId,
      agentId: f.yardieId,
      text: 'Publicar o relatório',
      status: 'active',
      progress: 30,
    });
    await engine.executeRun(await insertRun(f, 'Oi', new Date()));
    expect(prompts[0]).toContain(
      `id=${goalId} (30%) ${JSON.stringify('Publicar o relatório')}`,
    );
    expect(prompts[0]).toContain('update_goal');
  } finally {
    await f.close();
  }
});

it('A1: retryRun reenfileira a mesma run falha, incrementa turn_seq e limpa o erro', async () => {
  const f = await createEngineFixture();
  try {
    const queue = new MemoryJobQueue();
    const engine = createEngine({
      db: f.db,
      queue,
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const runId = await insertRun(f, 'Please retry', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({
        status: 'failed',
        turnSeq: 2,
        errorCode: 'timeout',
        errorMessage: 'slow',
        attempts: 4,
        finishedAt: new Date(),
      })
      .where(eq(schema.agentRuns.id, runId));
    queue.jobs.length = 0;

    const result = await engine.retryRun(runId);

    expect(result).toEqual({ ok: true });
    const [row] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    expect(row).toMatchObject({
      status: 'queued',
      turnSeq: 3,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      finishedAt: null,
    });
    expect(queue.jobs).toEqual([
      expect.objectContaining({
        name: 'agent_run.execute',
        payload: { runId },
        jobKey: `run:${runId}:3`,
      }),
    ]);
  } finally {
    await f.close();
  }
});

it('GUI-29 A2: retryRun publica run.updated da run reenfileirada', async () => {
  const f = await createEngineFixture();
  try {
    const published: Array<Record<string, unknown>> = [];
    const engine = createEngine({
      db: f.db,
      queue: new MemoryJobQueue(),
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: {
        publish: (event) =>
          void published.push(event as Record<string, unknown>),
      },
    });
    const runId = await insertRun(f, 'Please retry', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'failed', errorCode: 'timeout', finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, runId));
    const [run] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));

    expect(await engine.retryRun(runId)).toEqual({ ok: true });

    expect(published).toContainEqual(
      expect.objectContaining({
        type: 'run.updated',
        orgId: f.orgId,
        channelId: run?.channelId,
        runId,
      }),
    );
  } finally {
    await f.close();
  }
});

it('A2: retryRun recusa run que não falhou ou que pertence a uma tarefa, sem alterar a linha', async () => {
  const f = await createEngineFixture();
  try {
    const queue = new MemoryJobQueue();
    const engine = createEngine({
      db: f.db,
      queue,
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'ok', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const doneRunId = await insertRun(f, 'Already done', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'done', turnSeq: 1 })
      .where(eq(schema.agentRuns.id, doneRunId));
    expect(await engine.retryRun(doneRunId)).toEqual({
      ok: false,
      code: 'not_failed',
    });

    await engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Tarefa falha',
      criteria: ['Feito'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const taskRunId = queue.jobs.at(-1)?.payload.runId as string;
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'failed' })
      .where(eq(schema.agentRuns.id, taskRunId));
    queue.jobs.length = 0;
    expect(await engine.retryRun(taskRunId)).toEqual({
      ok: false,
      code: 'task_not_blocked',
    });

    const [row] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, taskRunId));
    expect(row).toMatchObject({ status: 'failed', turnSeq: 1 });
    expect(queue.jobs).toEqual([]);
  } finally {
    await f.close();
  }
});

it('A3: depois do retry, executeRun conclui a mesma run com a mesma mensagem de origem', async () => {
  const f = await createEngineFixture();
  try {
    const queue = new MemoryJobQueue();
    const engine = createEngine({
      db: f.db,
      queue,
      brainFor: () => ({
        kind: 'claude_code',
        async *run() {
          yield { type: 'done', text: 'segunda tentativa', sessionId: null };
        },
      }),
      events: { publish() {} },
    });
    const runId = await insertRun(f, 'Please retry', new Date());
    await f.db
      .update(schema.agentRuns)
      .set({ status: 'failed', turnSeq: 1, errorCode: 'timeout' })
      .where(eq(schema.agentRuns.id, runId));
    expect(await engine.retryRun(runId)).toEqual({ ok: true });
    const job = queue.jobs.find((j) => j.payload.runId === runId);
    expect(job).toBeDefined();
    await engine.executeRun(runId);

    const [row] = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, runId));
    expect(row).toMatchObject({ status: 'done' });
    const runs = await f.db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.triggerMessageId, row!.triggerMessageId));
    expect(runs.map((r) => r.id)).toEqual([runId]);
  } finally {
    await f.close();
  }
});

describe('passo 12 · 05: reexecução de tarefa e de delegação (GUI-33)', () => {
  const failingThenOk = () => {
    let calls = 0;
    return () => ({
      kind: 'claude_code' as const,
      async *run() {
        calls += 1;
        if (calls === 1) {
          yield {
            type: 'error' as const,
            code: 'cli_not_logged_in' as const,
            message: 'Sessão CLI ausente.',
            retryable: false,
          };
          return;
        }
        yield {
          type: 'done' as const,
          text: 'segunda tentativa',
          sessionId: null,
        };
      },
    });
  };

  const createFailedTask = async (
    f: Awaited<ReturnType<typeof createEngineFixture>>,
  ) => {
    const task = await f.engine.createTask({
      orgId: f.orgId,
      channelId: f.channelId,
      author: { kind: 'member', memberId: f.memberId },
      title: 'Executar análise',
      criteria: ['Análise concluída'],
      assigneeAgentId: f.yardieId,
      verifierAgentId: f.yardieId,
    });
    const runId = f.queue.jobs[0]?.payload.runId as string;
    await f.db
      .update(schema.tasks)
      .set({ attempts: 2 })
      .where(eq(schema.tasks.id, task.id));
    await f.engine.executeRun(runId);
    expect((await f.engine.loadRun(runId)).status).toBe('failed');
    return { task, runId };
  };

  it('A1: run de tarefa falha volta a queued e a tarefa volta a in_progress sem blocker', async () => {
    const f = await createEngineFixture(failingThenOk());
    try {
      const { task, runId } = await createFailedTask(f);
      f.queue.jobs.length = 0;

      expect(await f.engine.retryRun(runId, { memberId: f.memberId })).toEqual({
        ok: true,
      });

      const [row] = await f.db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, runId));
      expect(row).toMatchObject({
        status: 'queued',
        attempts: 0,
        errorCode: null,
      });
      expect(f.queue.jobs).toEqual([
        expect.objectContaining({
          name: 'agent_run.execute',
          payload: { runId },
          jobKey: `run:${runId}:${row!.turnSeq}`,
        }),
      ]);
      expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
        status: 'in_progress',
        blocker: null,
        attempts: 2,
      });
      const events = await f.engine.loadTaskEvents(f.orgId, task.id);
      expect(events.map(({ kind }) => kind)).toEqual([
        'created',
        'started',
        'blocked',
        'unblocked',
      ]);
    } finally {
      await f.close();
    }
  });

  it('A2: depois do retry, executeRun roda a mesma run de tarefa sem criar run nova', async () => {
    const f = await createEngineFixture(failingThenOk());
    try {
      const { task, runId } = await createFailedTask(f);
      expect(await f.engine.retryRun(runId, { memberId: f.memberId })).toEqual({
        ok: true,
      });
      await f.engine.executeRun(runId);

      expect((await f.engine.loadRun(runId)).status).not.toBe('failed');
      const taskRuns = await f.db
        .select({ id: schema.agentRuns.id })
        .from(schema.agentRuns)
        .where(
          and(
            eq(schema.agentRuns.taskId, task.id),
            eq(schema.agentRuns.reason, 'task'),
          ),
        );
      expect(taskRuns.map(({ id }) => id)).toEqual([runId]);
    } finally {
      await f.close();
    }
  });

  it('A3: run de verificação falha volta a queued e a tarefa volta a in_review', async () => {
    const f = await createEngineFixture(failingThenOk());
    try {
      const { task, runId } = await createFailedTask(f);
      await f.db
        .update(schema.agentRuns)
        .set({ reason: 'verify' })
        .where(eq(schema.agentRuns.id, runId));

      expect(await f.engine.retryRun(runId, { memberId: f.memberId })).toEqual({
        ok: true,
      });

      expect((await f.engine.loadRun(runId)).status).toBe('queued');
      expect(await f.engine.loadTask(f.orgId, task.id)).toMatchObject({
        status: 'in_review',
        blocker: null,
      });
    } finally {
      await f.close();
    }
  });

  it('A4: tarefa que já não está bloqueada por run_failed devolve task_not_blocked sem mudar nada', async () => {
    const f = await createEngineFixture(failingThenOk());
    try {
      const { task, runId } = await createFailedTask(f);
      await f.db
        .update(schema.tasks)
        .set({ status: 'in_progress', blocker: null })
        .where(eq(schema.tasks.id, task.id));
      f.queue.jobs.length = 0;

      expect(await f.engine.retryRun(runId, { memberId: f.memberId })).toEqual({
        ok: false,
        code: 'task_not_blocked',
      });

      expect((await f.engine.loadRun(runId)).status).toBe('failed');
      expect((await f.engine.loadTask(f.orgId, task.id)).status).toBe(
        'in_progress',
      );
      expect(f.queue.jobs).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it('A5: filha falha volta a queued com o pai esperando; com o pai concluído devolve parent_not_waiting', async () => {
    const f = await createEngineFixture();
    try {
      const parentId = await insertRun(f, 'Delegue', new Date());
      const [parent] = await f.db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, parentId));
      await f.db
        .update(schema.agentRuns)
        .set({ status: 'waiting_agents' })
        .where(eq(schema.agentRuns.id, parentId));
      const childAgentId = newId();
      await f.db.insert(schema.agents).values({
        id: childAgentId,
        orgId: f.orgId,
        name: 'Filha',
        handle: 'filha',
        instructions: '',
        brain: 'claude_code',
      });
      const childId = newId();
      await f.db.insert(schema.agentRuns).values({
        id: childId,
        orgId: f.orgId,
        agentId: childAgentId,
        channelId: f.channelId,
        triggerMessageId: parent!.triggerMessageId,
        status: 'failed',
        turnSeq: 1,
        hop: 1,
        reason: 'handoff',
        parentRunId: parentId,
        task: 'Etapa',
        errorCode: 'timeout',
        transcript: { version: 1, turns: [] },
      });

      expect(
        await f.engine.retryRun(childId, { memberId: f.memberId }),
      ).toEqual({ ok: true });
      expect((await f.engine.loadRun(childId)).status).toBe('queued');

      await f.db
        .update(schema.agentRuns)
        .set({ status: 'failed' })
        .where(eq(schema.agentRuns.id, childId));
      await f.db
        .update(schema.agentRuns)
        .set({ status: 'done' })
        .where(eq(schema.agentRuns.id, parentId));
      expect(
        await f.engine.retryRun(childId, { memberId: f.memberId }),
      ).toEqual({ ok: false, code: 'parent_not_waiting' });
      expect((await f.engine.loadRun(childId)).status).toBe('failed');
    } finally {
      await f.close();
    }
  });
});
