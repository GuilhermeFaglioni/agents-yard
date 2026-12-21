import { expect, it } from 'bun:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { newId, schema, seedWorkspace } from './index';
import * as dbSchema from './schema';
import { createBlankPGlite, createTestDb } from './testing';

// Aplica migrações de verdade sobre dados populados, uma a uma; o custo é do próprio teste (spec
// docs/specs/estabilidade/02-banco-de-teste-rapido.md, R3). O limite global segue em 5 s para o resto.
const MIGRATION_TEST_TIMEOUT_MS = 15_000;

it('keeps migration timestamps increasing so existing databases apply each migration', async () => {
  const path = fileURLToPath(
    new URL('../drizzle/meta/_journal.json', import.meta.url),
  );
  const journal = JSON.parse(await readFile(path, 'utf8')) as {
    entries: { tag: string; when: number }[];
  };
  for (let index = 1; index < journal.entries.length; index++) {
    const previous = journal.entries[index - 1]!;
    const current = journal.entries[index]!;
    expect(
      current.when,
      `${current.tag} must follow ${previous.tag}`,
    ).toBeGreaterThan(previous.when);
  }
});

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

it(
  'migrations 0003–0014 preserve populated agents, messages, runs, and legacy tasks',
  async () => {
    const client = await createBlankPGlite();
    const db = drizzle(client, { schema: dbSchema });
    const migrationsDir = fileURLToPath(
      new URL('../drizzle/', import.meta.url),
    );
    const temporaryDir = await mkdtemp(join(tmpdir(), 'agents-yard-passo3-'));
    try {
      const baselineDir = join(temporaryDir, 'baseline');
      const metadataDir = join(baselineDir, 'meta');
      await mkdir(metadataDir, { recursive: true });
      for (const name of [
        '0000_foamy_blockbuster.sql',
        '0001_passo1_esquema.sql',
        '0002_closed_talisman.sql',
      ]) {
        await cp(join(migrationsDir, name), join(baselineDir, name));
      }
      const journal = JSON.parse(
        await readFile(join(migrationsDir, 'meta/_journal.json'), 'utf8'),
      ) as { entries: unknown[]; [key: string]: unknown };
      await writeFile(
        join(metadataDir, '_journal.json'),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, 3) }),
      );
      await migrate(db, { migrationsFolder: baselineDir });
      await client.query(`
      insert into organizations (id, name, slug) values
        ('org-single', 'Single', 'single'),
        ('org-many', 'Many', 'many')
    `);
      await client.query(`
      insert into agents (id, org_id, name, handle, instructions, brain, created_at) values
        ('agent-single', 'org-single', 'Single', 'single', 'x', 'claude_code', '2026-01-01T00:00:00Z'),
        ('agent-old', 'org-many', 'Old', 'old', 'x', 'claude_code', '2026-01-01T00:00:00Z'),
        ('agent-new', 'org-many', 'New', 'new', 'x', 'claude_code', '2026-01-02T00:00:00Z')
    `);
      await client.query(`
      insert into "user" (id, name, email) values
        ('pop-user', 'Populated user', 'populated@example.test')
    `);
      await client.query(`
      insert into members (id, org_id, user_id, role) values
        ('pop-member', 'org-single', 'pop-user', 'owner')
    `);
      await client.query(`
      insert into machines (id, org_id, name, token_hash) values
        ('pop-machine', 'org-single', 'local', 'pop-token')
    `);
      await client.query(`
      insert into channels (id, org_id, name) values
        ('pop-channel', 'org-single', 'general')
    `);
      await client.query(`
      insert into channel_members (id, org_id, channel_id, member_id, agent_id) values
        ('pop-member-link', 'org-single', 'pop-channel', 'pop-member', null),
        ('pop-agent-link', 'org-single', 'pop-channel', null, 'agent-single')
    `);
      await client.query(`
      insert into messages (id, org_id, channel_id, author_kind, author_member_id, body, hop) values
        ('pop-message', 'org-single', 'pop-channel', 'member', 'pop-member', 'Existing message', 0)
    `);
      await client.query(`
      insert into agent_runs (id, org_id, agent_id, channel_id, trigger_message_id, status, hop, transcript) values
        ('pop-run', 'org-single', 'agent-single', 'pop-channel', 'pop-message', 'done', 0, '{"version":1,"turns":[]}')
    `);
      await client.query(`
      insert into agent_run_steps (id, org_id, run_id, seq, kind, data) values
        ('pop-step', 'org-single', 'pop-run', 1, 'message', '{"messageId":"pop-message"}')
    `);

      await cp(
        join(migrationsDir, '0003_passo3_time.sql'),
        join(baselineDir, '0003_passo3_time.sql'),
      );
      await cp(
        join(migrationsDir, '0004_foamy_doctor_strange.sql'),
        join(baselineDir, '0004_foamy_doctor_strange.sql'),
      );
      await cp(
        join(migrationsDir, '0005_thankful_tiger_shark.sql'),
        join(baselineDir, '0005_thankful_tiger_shark.sql'),
      );
      await cp(
        join(migrationsDir, '0006_brief_hulk.sql'),
        join(baselineDir, '0006_brief_hulk.sql'),
      );
      await cp(
        join(migrationsDir, '0007_passo4_tarefas.sql'),
        join(baselineDir, '0007_passo4_tarefas.sql'),
      );
      await cp(
        join(migrationsDir, '0008_colossal_forge.sql'),
        join(baselineDir, '0008_colossal_forge.sql'),
      );
      await cp(
        join(migrationsDir, '0009_bouncy_lyja.sql'),
        join(baselineDir, '0009_bouncy_lyja.sql'),
      );
      await cp(
        join(migrationsDir, '0010_passo5_times.sql'),
        join(baselineDir, '0010_passo5_times.sql'),
      );
      await cp(
        join(migrationsDir, '0011_curly_killer_shrike.sql'),
        join(baselineDir, '0011_curly_killer_shrike.sql'),
      );
      await cp(
        join(migrationsDir, '0012_dry_ronan.sql'),
        join(baselineDir, '0012_dry_ronan.sql'),
      );
      await cp(
        join(migrationsDir, '0013_passo6_dm.sql'),
        join(baselineDir, '0013_passo6_dm.sql'),
      );
      await cp(
        join(migrationsDir, '0014_bouncy_bastion.sql'),
        join(baselineDir, '0014_bouncy_bastion.sql'),
      );
      await cp(
        join(migrationsDir, '0015_clean_nuke.sql'),
        join(baselineDir, '0015_clean_nuke.sql'),
      );
      await cp(
        join(migrationsDir, '0016_skill_catalog.sql'),
        join(baselineDir, '0016_skill_catalog.sql'),
      );
      await cp(
        join(migrationsDir, '0017_loose_wrecker.sql'),
        join(baselineDir, '0017_loose_wrecker.sql'),
      );
      await cp(
        join(migrationsDir, '0018_perpetual_ben_parker.sql'),
        join(baselineDir, '0018_perpetual_ben_parker.sql'),
      );
      await cp(
        join(migrationsDir, '0019_sparkling_sabretooth.sql'),
        join(baselineDir, '0019_sparkling_sabretooth.sql'),
      );
      await cp(
        join(migrationsDir, '0020_yielding_kronos.sql'),
        join(baselineDir, '0020_yielding_kronos.sql'),
      );
      await cp(
        join(migrationsDir, '0021_mcp_cli_secrets.sql'),
        join(baselineDir, '0021_mcp_cli_secrets.sql'),
      );
      await cp(
        join(migrationsDir, '0022_dev_teams.sql'),
        join(baselineDir, '0022_dev_teams.sql'),
      );
      await cp(
        join(migrationsDir, '0023_mcp_oauth_expiry.sql'),
        join(baselineDir, '0023_mcp_oauth_expiry.sql'),
      );
      await writeFile(
        join(metadataDir, '_journal.json'),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, 10) }),
      );
      await migrate(db, { migrationsFolder: baselineDir });

      await client.query(`
      insert into tasks (id, org_id, channel_id, title, description, criteria,
        assignee_agent_id, verifier_agent_id, created_by_member_id, status)
      values ('legacy-task', 'org-single', 'pop-channel', 'Legacy task', '',
        '[{"id":"legacy-c1","text":"still valid"}]', 'agent-single', 'agent-single',
        'pop-member', 'in_progress')
    `);
      await client.query(`
      insert into task_events (id, task_id, org_id, seq, kind, data)
      values ('legacy-event', 'legacy-task', 'org-single', 1, 'created', '{"title":"Legacy task"}')
    `);
      await client.query(`
      update tasks set source_message_id = 'pop-message' where id = 'legacy-task'
    `);
      await client.query(`
      update messages set task_id = 'legacy-task' where id = 'pop-message'
    `);
      await client.query(`
      update agent_runs set task_id = 'legacy-task', reason = 'task' where id = 'pop-run'
    `);
      await writeFile(
        join(metadataDir, '_journal.json'),
        JSON.stringify({ ...journal, entries: journal.entries.slice(0, 15) }),
      );
      await migrate(db, { migrationsFolder: baselineDir });

      const rows = await db.execute(sql`
      select id, role, description from agents order by id
    `);
      expect(rows.rows).toEqual([
        { id: 'agent-new', role: 'agent', description: '' },
        {
          id: 'agent-old',
          role: 'workspace_bot',
          description:
            'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo',
        },
        {
          id: 'agent-single',
          role: 'workspace_bot',
          description:
            'Bot do workspace: conhece o Agents Yard, responde quando ninguém foi chamado e repassa ao agente certo',
        },
      ]);
      expect(
        (
          await db.execute(sql`
          select messages.id as message_id, messages.task_id, agent_runs.id as run_id,
            agent_runs.reason, agent_runs.task_id as run_task_id,
            agent_run_steps.id as step_id, agent_run_steps.kind as step_kind
          from messages
          inner join agent_runs on agent_runs.trigger_message_id = messages.id
          inner join agent_run_steps on agent_run_steps.run_id = agent_runs.id
          where messages.id = 'pop-message'
        `)
        ).rows,
      ).toEqual([
        {
          message_id: 'pop-message',
          task_id: 'legacy-task',
          run_id: 'pop-run',
          reason: 'task',
          run_task_id: 'legacy-task',
          step_id: 'pop-step',
          step_kind: 'message',
        },
      ]);
      expect(
        (
          await db.execute(sql`
          select id, channel_id, origin_channel_id, origin_message_id,
            assignee_kind, assignee_agent_id, has_blocked_child
          from tasks where id = 'legacy-task'
        `)
        ).rows,
      ).toEqual([
        {
          id: 'legacy-task',
          channel_id: null,
          origin_channel_id: 'pop-channel',
          origin_message_id: 'pop-message',
          assignee_kind: 'agent',
          assignee_agent_id: 'agent-single',
          has_blocked_child: false,
        },
      ]);
      expect(
        (
          await db.execute(sql`
          select messages.id as message_id, messages.channel_id,
            messages.task_id, agent_runs.channel_id as run_channel_id,
            agent_runs.task_id as run_task_id, agent_runs.reason
          from messages join agent_runs on agent_runs.trigger_message_id = messages.id
          where messages.id = 'pop-message'
        `)
        ).rows,
      ).toEqual([
        {
          message_id: 'pop-message',
          channel_id: 'pop-channel',
          task_id: 'legacy-task',
          run_channel_id: 'pop-channel',
          run_task_id: 'legacy-task',
          reason: 'task',
        },
      ]);
      await expect(
        client.query(`
        insert into agents (id, org_id, name, handle, instructions, brain, role)
        values ('second-bot', 'org-single', 'Second', 'second', 'x', 'claude_code', 'workspace_bot')
      `),
      ).rejects.toThrow();
    } finally {
      await client.close();
      await rm(temporaryDir, { recursive: true, force: true });
    }
  },
  MIGRATION_TEST_TIMEOUT_MS,
);

it('A2: valida esforço, papel, motivo e limites de texto do passo 3', async () => {
  const db = await createTestDb();
  const expectConstraintFailure = async (operation: PromiseLike<unknown>) => {
    let failed = false;
    try {
      await operation;
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  };
  try {
    await db.insert(schema.organizations).values({
      id: 'org-step3-checks',
      name: 'Checks',
      slug: 'step3-checks',
    });
    await db.insert(schema.channels).values({
      id: 'channel-step3-checks',
      orgId: 'org-step3-checks',
      name: 'checks',
      topic: 't'.repeat(280),
    });
    await db.insert(schema.machines).values({
      id: 'machine-step3-checks',
      orgId: 'org-step3-checks',
      name: 'checks',
      tokenHash: 'c'.repeat(64),
    });
    await db.insert(schema.agents).values({
      id: 'agent-step3-checks',
      orgId: 'org-step3-checks',
      name: 'Checks',
      handle: 'checks',
      instructions: 'Checks',
      brain: 'claude_code',
      machineId: 'machine-step3-checks',
      description: 'd'.repeat(280),
      effort: 'xhigh',
      role: 'agent',
    });
    await db.insert(schema.messages).values({
      id: 'message-step3-checks',
      orgId: 'org-step3-checks',
      channelId: 'channel-step3-checks',
      authorKind: 'system',
      body: 'System notice',
      hop: 0,
    });
    await db.insert(schema.agentRuns).values({
      id: 'run-step3-checks',
      orgId: 'org-step3-checks',
      agentId: 'agent-step3-checks',
      channelId: 'channel-step3-checks',
      triggerMessageId: 'message-step3-checks',
      status: 'queued',
      hop: 0,
      transcript: { version: 1, turns: [] },
      reason: 'handoff',
    });

    await expectConstraintFailure(
      db
        .update(schema.agents)
        .set({ effort: 'extreme' })
        .where(eq(schema.agents.id, 'agent-step3-checks')),
    );
    await expectConstraintFailure(
      db
        .update(schema.agents)
        .set({ role: 'chief' })
        .where(eq(schema.agents.id, 'agent-step3-checks')),
    );
    await expectConstraintFailure(
      db
        .update(schema.agents)
        .set({ description: 'd'.repeat(281) })
        .where(eq(schema.agents.id, 'agent-step3-checks')),
    );
    await expectConstraintFailure(
      db
        .update(schema.channels)
        .set({ topic: 't'.repeat(281) })
        .where(eq(schema.channels.id, 'channel-step3-checks')),
    );
    await expectConstraintFailure(
      db
        .update(schema.agentRuns)
        .set({ reason: 'automatic' })
        .where(eq(schema.agentRuns.id, 'run-step3-checks')),
    );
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
      'message_sent',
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
          seq: 6,
          kind: 'unknown',
          data: {},
        }),
      ),
    ).rejects.toThrow();
    await db.insert(schema.tasks).values({
      id: 'task-message-sent',
      orgId: 'org-run',
      title: 'Message task',
      criteria: [{ id: 'message-criterion', text: 'Send a message' }],
      assigneeKind: 'agent',
      assigneeAgentId: 'agent-run',
      verifierAgentId: 'agent-run',
      createdByAgentId: 'agent-run',
      status: 'in_progress',
    });
    await db.insert(schema.taskEvents).values({
      id: 'event-message-sent',
      taskId: 'task-message-sent',
      orgId: 'org-run',
      seq: 1,
      kind: 'message_sent',
      actorAgentId: 'agent-run',
      data: {
        to: '#general',
        channelId: 'channel-run',
        messageId: 'message-run',
      },
    });
    expect(await db.select().from(schema.taskEvents)).toMatchObject([
      { kind: 'message_sent', data: { to: '#general' } },
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A1: aceita dm e message como motivos de execução', async () => {
  const db = await createTestDb();
  try {
    await seedRunContext(db);
    for (const reason of ['dm', 'message'] as const) {
      const triggerMessageId = `message-${reason}`;
      await db.insert(schema.messages).values({
        id: triggerMessageId,
        orgId: 'org-run',
        channelId: 'channel-run',
        authorKind: 'system',
        body: reason,
        hop: 0,
      });
      await db.insert(schema.agentRuns).values({
        id: `run-${reason}`,
        orgId: 'org-run',
        agentId: 'agent-run',
        channelId: 'channel-run',
        triggerMessageId,
        status: 'queued',
        hop: 0,
        reason,
        transcript: { version: 1, turns: [] },
      });
    }
    expect(
      (await db.select().from(schema.agentRuns))
        .map((run) => run.reason)
        .sort(),
    ).toEqual(['dm', 'message']);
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
