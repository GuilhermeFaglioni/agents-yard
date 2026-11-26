import { describe, expect, it } from 'bun:test';
import {
  dueSpan,
  dueState,
  joinDue,
  REMINDER_OPTIONS,
  reminderValid,
  splitDue,
} from './due';

const now = new Date('2026-11-25T12:00:00.000Z');
const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
const H = 3_600_000;

describe('estado do prazo', () => {
  it('sem prazo ou tarefa encerrada: nada a mostrar', () => {
    expect(dueState({ dueAt: null, status: 'open' }, now)).toBe('none');
    expect(dueState({ status: 'open' }, now)).toBe('none');
    expect(dueState({ dueAt: at(-H), status: 'done' }, now)).toBe('none');
    expect(dueState({ dueAt: at(-H), status: 'canceled' }, now)).toBe('none');
  });
  it('vence em até 24 h: aviso; mais longe: só a data', () => {
    expect(dueState({ dueAt: at(H), status: 'open' }, now)).toBe('soon');
    expect(dueState({ dueAt: at(23 * H), status: 'in_progress' }, now)).toBe(
      'soon',
    );
    expect(dueState({ dueAt: at(48 * H), status: 'open' }, now)).toBe('ok');
  });
  it('vencida (pelo relógio ou por overdueAt) e ainda ativa: atrasada', () => {
    expect(dueState({ dueAt: at(-H), status: 'in_review' }, now)).toBe(
      'overdue',
    );
    expect(
      dueState({ dueAt: at(H), overdueAt: at(-1000), status: 'blocked' }, now),
    ).toBe('overdue');
  });
  it('intervalo relativo em min, h ou d', () => {
    expect(dueSpan(5 * 60_000)).toEqual({ unit: 'min', n: 5 });
    expect(dueSpan(90 * 60_000)).toEqual({ unit: 'h', n: 2 });
    expect(dueSpan(50 * H)).toEqual({ unit: 'd', n: 2 });
    expect(dueSpan(-5 * 60_000)).toEqual({ unit: 'min', n: 5 });
  });
});

describe('campo data + hora', () => {
  it('junta data e hora locais em ISO e separa de volta', () => {
    const iso = joinDue('2026-11-30', '18:00') as string;
    expect(iso).toBe(new Date(2026, 10, 30, 18, 0).toISOString());
    expect(splitDue(iso)).toEqual({ date: '2026-11-30', time: '18:00' });
  });
  it('sem data não há prazo; sem hora vale 18:00', () => {
    expect(joinDue('', '10:00')).toBeNull();
    expect(joinDue('2026-11-30', '')).toBe(
      new Date(2026, 10, 30, 18, 0).toISOString(),
    );
    expect(splitDue(null)).toEqual({ date: '', time: '18:00' });
  });
  it('lembrete: 1 a 10080 minutos, padrão 60', () => {
    expect(REMINDER_OPTIONS).toContain(60);
    expect(reminderValid(1)).toBe(true);
    expect(reminderValid(10080)).toBe(true);
    expect(reminderValid(0)).toBe(false);
    expect(reminderValid(10081)).toBe(false);
    expect(reminderValid(1.5)).toBe(false);
  });
});
