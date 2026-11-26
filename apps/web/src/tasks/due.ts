import type { TaskDTO } from '../chat/types';

/** Estados em que o prazo ainda importa (o servidor só lembra e escala tarefas ativas). */
const ACTIVE = new Set<TaskDTO['status']>([
  'open',
  'in_progress',
  'blocked',
  'in_review',
]);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const DEFAULT_REMINDER_MINUTES = 60;
export const MIN_REMINDER = 1;
export const MAX_REMINDER = 10_080;
/** Antecedências oferecidas no formulário (min); o valor salvo fora da lista é preservado. */
export const REMINDER_OPTIONS: readonly number[] = [15, 30, 60, 120, 1440];
export const DEFAULT_DUE_TIME = '18:00';

export type DueState = 'none' | 'ok' | 'soon' | 'overdue';

/**
 * `soon`: vence em até 24 h (selo âmbar); `overdue`: vencida ou marcada atrasada pelo servidor (`overdueAt`),
 * ainda ativa. Tarefa encerrada ou sem prazo não mostra nada.
 */
export function dueState(
  task: Pick<TaskDTO, 'status'> & {
    dueAt?: string | null | undefined;
    overdueAt?: string | null | undefined;
  },
  now: Date = new Date(),
): DueState {
  if (!task.dueAt || !ACTIVE.has(task.status)) return 'none';
  const left = new Date(task.dueAt).getTime() - now.getTime();
  if (task.overdueAt || left <= 0) return 'overdue';
  return left <= DAY ? 'soon' : 'ok';
}

/** Tempo até (ou desde) o prazo, em min / h / d arredondados. */
export function dueSpan(ms: number): { unit: 'min' | 'h' | 'd'; n: number } {
  const abs = Math.abs(ms);
  if (abs < HOUR)
    return { unit: 'min', n: Math.max(1, Math.round(abs / 60_000)) };
  if (abs < DAY) return { unit: 'h', n: Math.round(abs / HOUR) };
  return { unit: 'd', n: Math.round(abs / DAY) };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Data (`YYYY-MM-DD`) e hora (`HH:MM`) locais de um ISO; sem prazo, só a hora padrão. */
export function splitDue(iso: string | null | undefined): {
  date: string;
  time: string;
} {
  if (!iso) return { date: '', time: DEFAULT_DUE_TIME };
  const d = new Date(iso);
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/** Data + hora locais → ISO UTC; sem data não há prazo (`null`); sem hora vale 18:00. */
export function joinDue(date: string, time: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const t = /^(\d{2}):(\d{2})$/.exec(time || DEFAULT_DUE_TIME);
  const hour = t ? Number(t[1]) : 18;
  const minute = t ? Number(t[2]) : 0;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    hour,
    minute,
  );
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const reminderValid = (n: number): boolean =>
  Number.isInteger(n) && n >= MIN_REMINDER && n <= MAX_REMINDER;

/** Antecedência em min / h / d inteiros (60 → 1 h; 1440 → 1 d; 90 → 90 min). */
export function reminderParts(minutes: number): {
  unit: 'min' | 'h' | 'd';
  n: number;
} {
  if (minutes % 1440 === 0) return { unit: 'd', n: minutes / 1440 };
  if (minutes % 60 === 0) return { unit: 'h', n: minutes / 60 };
  return { unit: 'min', n: minutes };
}
