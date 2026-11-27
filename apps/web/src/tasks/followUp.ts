import type {
  FollowUpInterval,
  FollowUpMode,
  MessageDTO,
  TaskDTO,
} from '../chat/types';

export const FOLLOW_UP_INTERVALS: readonly FollowUpInterval[] = [5, 15, 30, 60];
export const FOLLOW_UP_MODES: readonly FollowUpMode[] = [
  'live',
  'checkups',
  'result_only',
];
export const DEFAULT_FOLLOW_UP_INTERVAL: FollowUpInterval = 15;

/** Acompanhamento efetivo da tarefa; servidor anterior ao passo 9 não manda o campo: ao vivo, 15 min. */
export function followUpOf(
  task: Pick<TaskDTO, 'followUp' | 'followUpInterval'>,
): { mode: FollowUpMode; interval: FollowUpInterval } {
  return {
    mode: task.followUp ?? 'live',
    interval: task.followUpInterval ?? DEFAULT_FOLLOW_UP_INTERVAL,
  };
}

/** Resumo de check-up: autor `system` com `metadata.checkup` (R12). */
export const isCheckup = (
  m: Pick<MessageDTO, 'author' | 'metadata'>,
): boolean => m.author.kind === 'system' && !!m.metadata?.checkup;

/**
 * Espelha o filtro do servidor (R12): em check-ups e só resultado as mensagens do agente ficam ocultas; só resultado
 * oculta também os check-ups. Mensagens do sistema (resultado, impedimento, âncora) e aprovações nunca somem.
 * O transcript e os passos continuam inteiros nos detalhes da tarefa.
 */
export function hiddenByFollowUp(
  message: Pick<MessageDTO, 'author' | 'metadata'>,
  task: Pick<TaskDTO, 'followUp'> | undefined,
): boolean {
  const mode = task?.followUp ?? 'live';
  if (mode === 'live') return false;
  if (message.author.kind === 'system')
    return mode === 'result_only' && isCheckup(message);
  return true;
}
