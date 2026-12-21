import { expect, it } from 'bun:test';
import { getTableName, sql } from 'drizzle-orm';
import { organizations, user } from './schema';
import { createTestDb } from './testing';

it('defines the auth user and tenant organization tables', () => {
  expect(getTableName(user)).toBe('user');
  expect(getTableName(organizations)).toBe('organizations');
});

it('A4: approvals tem colunas directory, reason e risk nullable (0044)', async () => {
  const db = await createTestDb();
  try {
    const columns = await db.execute(
      sql`select column_name, is_nullable from information_schema.columns where table_schema='public' and table_name='approvals' and column_name in ('directory','reason','risk')`,
    );
    const rows = (
      columns as { rows: { column_name: string; is_nullable: string }[] }
    ).rows;
    expect(rows.map((r) => r.column_name).sort()).toEqual([
      'directory',
      'reason',
      'risk',
    ]);
    expect(rows.every((r) => r.is_nullable === 'YES')).toBe(true);
    const check = await db.execute(
      sql`select conname from pg_constraint where conname = 'approvals_risk_check'`,
    );
    expect((check as { rows: unknown[] }).rows).toHaveLength(1);
  } finally {
    await db.$client.close();
  }
});

it('A10: 0027 stores organization-scoped agent rules with bounded text and source', async () => {
  const db = await createTestDb();
  try {
    const tables = await db.execute(
      sql`select table_name from information_schema.tables where table_schema='public' and table_name='agent_rules'`,
    );
    expect((tables as { rows: unknown[] }).rows).toHaveLength(1);
    const constraints = await db.execute(
      sql`select conname from pg_constraint where conname in ('agent_rules_text_length_check','agent_rules_source_check','skill_files_content_size_check')`,
    );
    expect((constraints as { rows: unknown[] }).rows).toHaveLength(3);
    const indexes = await db.execute(
      sql`select indexname from pg_indexes where schemaname='public' and indexname in ('agent_rules_org_agent_created_idx','agent_rules_tool_grant_unique')`,
    );
    expect((indexes as { rows: unknown[] }).rows).toHaveLength(2);
  } finally {
    await db.$client.close();
  }
});

it('passo 9 03: legacy skill attachments do not block migration and rules survive member deletion', async () => {
  const db = await createTestDb();
  try {
    const constraints = await db.execute(sql`
      select conname, convalidated, confdeltype, pg_get_constraintdef(oid) as definition
      from pg_constraint
      where conname in ('skill_files_content_size_check', 'agent_rules_author_member_id_fkey')
    `);
    const rows = (
      constraints as {
        rows: Array<{
          conname: string;
          convalidated: boolean;
          confdeltype: string;
          definition: string;
        }>;
      }
    ).rows;
    expect(rows).toHaveLength(2);
    const sizeCheck = rows.find(
      (row) => row.conname === 'skill_files_content_size_check',
    );
    expect(sizeCheck?.convalidated).toBe(false);
    expect(sizeCheck?.definition).toContain('10485760');
    expect(
      rows.find((row) => row.conname === 'agent_rules_author_member_id_fkey')
        ?.confdeltype,
    ).toBe('n');
  } finally {
    await db.$client.close();
  }
});

it('02-A1: 0015 adds default tools, bounded memories, and memory step kinds', async () => {
  const db = await createTestDb();
  try {
    const columns = await db.execute(
      sql`select table_name, column_name, column_default from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('agents','tools'),('agents','memory'),('teams','memory'))`,
    );
    expect((columns as { rows: unknown[] }).rows).toHaveLength(3);
    const checks = await db.execute(
      sql`select conname from pg_constraint where conname in ('agents_tools_check','agents_memory_length_check','teams_memory_length_check','agent_run_steps_kind_check')`,
    );
    expect((checks as { rows: unknown[] }).rows).toHaveLength(4);
  } finally {
    await db.$client.close();
  }
});

it('03-A1/03-A2/03-A4: 0016 creates scoped skill tables with attachment bounds', async () => {
  const db = await createTestDb();
  try {
    const tables = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_name in ('skills', 'skill_teams', 'skill_agents', 'skill_files')`,
    );
    expect((tables as { rows: unknown[] }).rows).toHaveLength(4);
    const constraints = await db.execute(
      sql`select conname from pg_constraint where conname in ('skills_scope_check', 'skill_files_content_size_check', 'agent_run_steps_kind_check')`,
    );
    expect((constraints as { rows: unknown[] }).rows).toHaveLength(3);
  } finally {
    await db.$client.close();
  }
});

it('A1: migração do passo 3 adiciona os campos de dados previstos', async () => {
  const db = await createTestDb();
  try {
    const result = await db.execute(sql`
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and (table_name, column_name) in (
          ('agents', 'description'), ('agents', 'effort'), ('agents', 'role'), ('agents', 'deleted_at'),
          ('channels', 'chief_agent_id'), ('channels', 'agents_always_reply'), ('channels', 'topic'),
          ('messages', 'root_message_id'), ('agent_runs', 'reason')
        )
    `);
    const columns = (
      result as { rows: Array<{ table_name: string; column_name: string }> }
    ).rows.map((row) => `${row.table_name}.${row.column_name}`);
    expect(columns.sort()).toEqual([
      'agent_runs.reason',
      'agents.deleted_at',
      'agents.description',
      'agents.effort',
      'agents.role',
      'channels.agents_always_reply',
      'channels.chief_agent_id',
      'channels.topic',
      'messages.root_message_id',
    ]);
  } finally {
    await db.$client.close();
  }
});

it('A1: migração 0013 adiciona dados de DM, leitura e mensagem enviada por tarefa', async () => {
  const db = await createTestDb();
  try {
    const result = await db.execute(sql`
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and (table_name, column_name) in (
          ('channels', 'kind'), ('channels', 'dm_key'),
          ('channel_reads', 'channel_id'), ('channel_reads', 'member_id'),
          ('channel_reads', 'last_read_message_id'), ('channel_reads', 'updated_at'),
          ('messages', 'sent_by_task_id')
        )
    `);
    const columns = (
      result as { rows: Array<{ table_name: string; column_name: string }> }
    ).rows.map((row) => `${row.table_name}.${row.column_name}`);
    expect(columns.sort()).toEqual([
      'channel_reads.channel_id',
      'channel_reads.last_read_message_id',
      'channel_reads.member_id',
      'channel_reads.updated_at',
      'channels.dm_key',
      'channels.kind',
      'messages.sent_by_task_id',
    ]);
    const indexes = await db.execute(sql`
      select indexname from pg_indexes
      where schemaname = 'public' and tablename = 'channels'
    `);
    expect(
      (indexes as { rows: Array<{ indexname: string }> }).rows.map(
        ({ indexname }) => indexname,
      ),
    ).toContain('channels_org_dm_key_unique');
  } finally {
    await db.$client.close();
  }
});

it('A1: migração do passo 4 cria tarefas, eventos e vínculos de execução', async () => {
  const db = await createTestDb();
  try {
    const result = await db.execute(sql`
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and (table_name, column_name) in (
          ('tasks', 'criteria'), ('tasks', 'status'), ('task_events', 'seq'),
          ('agent_runs', 'task_id'), ('messages', 'task_id')
        )
    `);
    const columns = (
      result as { rows: Array<{ table_name: string; column_name: string }> }
    ).rows.map((row) => `${row.table_name}.${row.column_name}`);
    expect(columns.sort()).toEqual([
      'agent_runs.task_id',
      'messages.task_id',
      'task_events.seq',
      'tasks.criteria',
      'tasks.status',
    ]);
  } finally {
    await db.$client.close();
  }
});

it('01-A1: 0021 stores MCP/CLI credentials only in secret ciphertext columns', async () => {
  const db = await createTestDb();
  try {
    const result = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_name in ('mcp_servers','cli_tools','agent_mcp_servers','agent_cli_tools','cli_tool_machine_status','mcp_oauth_attempts')`,
    );
    expect((result as { rows: unknown[] }).rows).toHaveLength(6);
    const cols = await db.execute(
      sql`select column_name from information_schema.columns where table_schema='public' and table_name='cli_tools'`,
    );
    const names = (cols as { rows: { column_name: string }[] }).rows.map(
      ({ column_name }) => column_name,
    );
    expect(names).toContain('env_ciphertext');
    expect(names).not.toContain('env');
  } finally {
    await db.$client.close();
  }
});

it('A1: 0026 adds routine, due date, follow-up, and overdue storage contracts', async () => {
  const db = await createTestDb();
  try {
    const columns = await db.execute(
      sql`select table_name, column_name from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('organizations','timezone'), ('tasks','due_at'), ('tasks','reminded_at'), ('tasks','overdue_at'), ('tasks','follow_up'), ('tasks','follow_up_interval'), ('tasks','origin_kind'), ('tasks','origin_id'), ('tasks','event_depth'), ('agents','default_follow_up'), ('agents','default_follow_up_interval'))`,
    );
    expect((columns as { rows: unknown[] }).rows).toHaveLength(11);
    const tables = await db.execute(
      sql`select table_name from information_schema.tables where table_schema = 'public' and table_name in ('routines', 'routine_runs')`,
    );
    expect((tables as { rows: unknown[] }).rows).toHaveLength(2);
    const indexes = await db.execute(
      sql`select indexname from pg_indexes where schemaname = 'public' and indexname in ('tasks_due_at_index', 'tasks_overdue_at_index', 'routines_org_enabled_next_run_index', 'routine_runs_status_scheduled_index')`,
    );
    expect((indexes as { rows: unknown[] }).rows).toHaveLength(4);
  } finally {
    await db.$client.close();
  }
});
