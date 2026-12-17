import { AlarmClock, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TaskDTO } from '../chat/types';
import { dueSpan, dueState } from '../tasks/due';
import { Tag } from '../ui/Tag';

type DueTask = Pick<TaskDTO, 'status'> & {
  dueAt?: string | null | undefined;
  overdueAt?: string | null | undefined;
};

/**
 * Selo de prazo (wireframe 10): `vence em 1 h` (relógio) (âmbar, até 24 h antes) e `atrasada` (alerta) (perigo).
 * `compact` usa só "atrasada" nos cartões; o painel mostra "atrasada há 3 h". Sem prazo ou tarefa encerrada: nada.
 */
export function DueTag({
  task,
  compact = false,
  now,
}: {
  task: DueTask;
  compact?: boolean;
  now?: Date;
}) {
  const { t } = useTranslation();
  const at = now ?? new Date();
  const state = dueState(task, at);
  if (state !== 'soon' && state !== 'overdue') return null;
  const span = dueSpan(new Date(task.dueAt as string).getTime() - at.getTime());
  const params = { n: span.n, unit: t(`dueUnit_${span.unit}`) };
  if (state === 'soon')
    return (
      <Tag tone="warn" data-due="soon">
        <AlarmClock size={14} aria-hidden="true" /> {t('dueSoon', params)}
      </Tag>
    );
  return (
    <Tag tone="danger" data-due="overdue">
      <TriangleAlert size={14} aria-hidden="true" />{' '}
      {compact ? t('dueLate') : t('dueOverdue', params)}
    </Tag>
  );
}
