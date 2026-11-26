import type { RoutineDTO } from '../chat/types';
import { cronToPreset } from './model';

const pad = (n: number) => String(n).padStart(2, '0');

/** Nome do dia da semana (0 = domingo) no idioma da tela. */
export function weekdayName(day: number, language: string): string {
  // 7/jan/2024 foi domingo
  return new Date(2024, 0, 7 + day).toLocaleDateString(language, {
    weekday: 'long',
  });
}

/** Resumo do gatilho como chave de i18n + parâmetros (a tela traduz). */
export function routineSummary(
  r: Pick<RoutineDTO, 'scheduleKind' | 'cronExpression' | 'eventFilter'>,
  language: string,
): { key: string; params: Record<string, unknown> } {
  if (r.scheduleKind === 'cron') {
    const preset = r.cronExpression ? cronToPreset(r.cronExpression) : null;
    if (!preset)
      return {
        key: 'routineSummaryCron',
        params: { cron: r.cronExpression ?? '' },
      };
    const time = `${pad(preset.hour)}:${pad(preset.minute)}`;
    if (preset.kind === 'daily')
      return { key: 'routineSummaryDaily', params: { time } };
    if (preset.kind === 'weekdays')
      return { key: 'routineSummaryWeekdays', params: { time } };
    return {
      key: 'routineSummaryWeekly',
      params: { day: weekdayName(preset.dayOfWeek, language), time },
    };
  }
  const events = r.eventFilter?.events ?? [];
  if (r.scheduleKind === 'webhook')
    return events.length
      ? {
          key: 'routineSummaryHookEvents',
          params: { events: events.join(', ') },
        }
      : { key: 'routineSummaryHookAny', params: {} };
  return events.length === 1
    ? { key: 'routineSummaryEvent', params: { event: events[0] } }
    : { key: 'routineSummaryEventAny', params: {} };
}
