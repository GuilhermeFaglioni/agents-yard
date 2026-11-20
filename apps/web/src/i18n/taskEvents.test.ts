import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

it('todo kind de task_events tem rótulo em PT e EN', () => {
  const sql = readFileSync(
    resolve(
      import.meta.dir,
      '../../../../packages/db/drizzle/0012_dry_ronan.sql',
    ),
    'utf8',
  );
  const kinds = [
    ...(sql.match(/task_events"\."kind" in \(([^)]*)\)/)?.[1] ?? '').matchAll(
      /'([a-z_]+)'/g,
    ),
  ].map((m) => m[1]);
  expect(kinds.length).toBeGreaterThan(10);
  const i18n = readFileSync(resolve(import.meta.dir, 'index.ts'), 'utf8');
  for (const kind of kinds) {
    expect(i18n.split(`taskEvent_${kind}:`).length - 1).toBe(2);
  }
});

it('A9: message_sent (migração 0013) tem rótulo em PT e EN', () => {
  const i18n = readFileSync(resolve(import.meta.dir, 'index.ts'), 'utf8');
  expect(i18n.split('taskEvent_message_sent:').length - 1).toBe(2);
});

it('run_summary (migração 0014) tem rótulo em PT e EN', () => {
  const sql = readFileSync(
    resolve(
      import.meta.dir,
      '../../../../packages/db/drizzle/0014_bouncy_bastion.sql',
    ),
    'utf8',
  );
  expect(sql).toContain("'run_summary'");
  const i18n = readFileSync(resolve(import.meta.dir, 'index.ts'), 'utf8');
  expect(i18n.split('taskEvent_run_summary:').length - 1).toBe(2);
});

it('review_verdict e fix_round têm rótulo em PT e EN', () => {
  const sql = readFileSync(
    resolve(
      import.meta.dir,
      '../../../../packages/db/drizzle/0018_perpetual_ben_parker.sql',
    ),
    'utf8',
  );
  expect(sql).toContain("'review_verdict'");
  expect(sql).toContain("'fix_round'");
  const i18n = readFileSync(resolve(import.meta.dir, 'index.ts'), 'utf8');
  for (const kind of ['review_verdict', 'fix_round'])
    expect(i18n.split(`taskEvent_${kind}:`).length - 1).toBe(2);
});

it('exibe retomada e o motivo child_done em PT e EN', () => {
  const i18n = readFileSync(resolve(import.meta.dir, 'index.ts'), 'utf8');
  expect(i18n).toContain("taskEvent_unblocked: 'retomada'");
  expect(i18n).toContain("taskEvent_unblocked: 'resumed'");
  expect(i18n.split('taskRunReason_child_done:').length - 1).toBe(2);
});
