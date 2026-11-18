import { describe, expect, it } from 'bun:test';
import { eventFixture, taskFixture } from './fixtures';
import {
  COLUMNS,
  criteriaProgress,
  criterionView,
  groupByColumn,
  isActive,
  matchesFilter,
  MAX_CRITERIA,
  pendingCount,
  validateTaskForm,
} from './model';

describe('A1: validação do formulário', () => {
  const ok = { title: 'Título', criteria: ['a'] };
  it('aceita título e 1 critério', () => {
    expect(validateTaskForm(ok)).toEqual({});
  });
  it('exige título', () => {
    expect(validateTaskForm({ ...ok, title: '  ' }).title).toBe('required');
  });
  it('título até 200', () => {
    expect(validateTaskForm({ ...ok, title: 'x'.repeat(201) }).title).toBe(
      'tooLong',
    );
  });
  it('exige ao menos 1 critério não vazio', () => {
    expect(validateTaskForm({ ...ok, criteria: [] }).criteria).toBe('min');
    expect(validateTaskForm({ ...ok, criteria: [' ', ''] }).criteria).toBe(
      'min',
    );
  });
  it('máximo de 20 critérios e 500 caracteres cada', () => {
    expect(
      validateTaskForm({
        ...ok,
        criteria: Array.from({ length: MAX_CRITERIA + 1 }, () => 'x'),
      }).criteria,
    ).toBe('max');
    expect(
      validateTaskForm({ ...ok, criteria: ['x'.repeat(501)] }).criteria,
    ).toBe('tooLong');
  });
  it('descrição até 20000', () => {
    expect(
      validateTaskForm({ ...ok, description: 'x'.repeat(20001) }).description,
    ).toBe('tooLong');
  });
});

describe('colunas e filtros', () => {
  const list = [
    taskFixture({ id: 'a', status: 'open' }),
    taskFixture({ id: 'b', status: 'in_progress' }),
    taskFixture({ id: 'c', status: 'in_review' }),
    taskFixture({ id: 'd', status: 'blocked' }),
    taskFixture({ id: 'e', status: 'done' }),
    taskFixture({ id: 'f', status: 'canceled' }),
  ];
  it('4 colunas; "open" entra em andamento; cancelada fica fora', () => {
    expect(COLUMNS.map((c) => c.id)).toEqual([
      'in_progress',
      'in_review',
      'blocked',
      'done',
    ]);
    const g = groupByColumn(list);
    expect(g.in_progress.map((x) => x.id)).toEqual(['a', 'b']);
    expect(g.in_review.map((x) => x.id)).toEqual(['c']);
    expect(g.blocked.map((x) => x.id)).toEqual(['d']);
    expect(g.done.map((x) => x.id)).toEqual(['e']);
  });
  it('isActive', () => {
    expect(isActive('blocked')).toBe(true);
    expect(isActive('done')).toBe(false);
    expect(isActive('canceled')).toBe(false);
  });
  it('mine=1: criadas por mim em blocked/in_review', () => {
    const mine = { mine: true } as const;
    const t = (o: object) => taskFixture(o);
    expect(matchesFilter(t({ status: 'blocked' }), mine, 'm1')).toBe(true);
    expect(matchesFilter(t({ status: 'in_review' }), mine, 'm1')).toBe(true);
    expect(matchesFilter(t({ status: 'in_progress' }), mine, 'm1')).toBe(false);
    expect(matchesFilter(t({ status: 'blocked' }), mine, 'm2')).toBe(false);
  });
  it('filtro por canal e status', () => {
    const t = taskFixture({ channelId: 'c1', status: 'done' });
    expect(matchesFilter(t, { channelId: 'c1' }, 'm1')).toBe(true);
    expect(matchesFilter(t, { channelId: 'c2' }, 'm1')).toBe(false);
    expect(matchesFilter(t, { status: 'blocked' }, 'm1')).toBe(false);
  });
  it('pendingCount conta as tarefas da lista "mine"', () => {
    expect(pendingCount(undefined)).toBe(0);
    expect(pendingCount([taskFixture()])).toBe(1);
  });
});

describe('critérios, evidência e veredito', () => {
  const task = taskFixture({ status: 'in_review' });
  it('progresso n/m: concluída = todos; demais = 0', () => {
    expect(criteriaProgress(taskFixture({ status: 'done' }))).toEqual({
      done: 2,
      total: 2,
    });
    expect(criteriaProgress(task)).toEqual({ done: 0, total: 2 });
  });
  it('evidência da última entrega e reprovados do último veredito', () => {
    const events = [
      eventFixture({
        seq: 1,
        kind: 'submitted',
        data: {
          summary: 'feito',
          evidence: [
            { criterionId: 'c1', text: 'rodei o linkcheck' },
            { criterionId: 'c2', text: 'revisei' },
          ],
        },
      }),
      eventFixture({
        seq: 2,
        kind: 'rejected',
        actor: { kind: 'agent', id: 'a1', name: 'Yardie' },
        data: { reason: 'faltou instalação', failed: ['c2'] },
      }),
    ];
    const v = criterionView(task, events);
    expect(v.map((c) => [c.id, c.evidence, c.verdict])).toEqual([
      ['c1', 'rodei o linkcheck', 'passed'],
      ['c2', 'revisei', 'failed'],
    ]);
  });
  it('aprovada: todos passed; sem veredito: pending', () => {
    const sub = eventFixture({
      seq: 1,
      kind: 'submitted',
      data: { summary: 's', evidence: [] },
    });
    expect(criterionView(task, [sub]).map((c) => c.verdict)).toEqual([
      'pending',
      'pending',
    ]);
    const app = eventFixture({ seq: 2, kind: 'approved' });
    expect(
      criterionView(taskFixture({ status: 'done' }), [sub, app]).map(
        (c) => c.verdict,
      ),
    ).toEqual(['passed', 'passed']);
  });
  it('nova entrega depois da reprovação zera o veredito antigo', () => {
    const events = [
      eventFixture({
        seq: 1,
        kind: 'rejected',
        data: { reason: 'x', failed: ['c1'] },
      }),
      eventFixture({
        seq: 2,
        kind: 'submitted',
        data: {
          summary: 's',
          evidence: [{ criterionId: 'c1', text: 'ok agora' }],
        },
      }),
    ];
    const v = criterionView(task, events);
    expect(v[0]?.verdict).toBe('pending');
    expect(v[0]?.evidence).toBe('ok agora');
  });
});
