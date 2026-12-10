import type { ChannelDisplay } from '../chat/types';

export const CHANNEL_DISPLAY_OPTIONS: readonly ChannelDisplay[] = [
  'running',
  'done',
  'message',
  'hidden',
];

/** Modo efetivo; servidor anterior ao campo = enquanto executa (comportamento de antes). */
export const channelDisplayOf = (task: {
  channelDisplay?: ChannelDisplay;
}): ChannelDisplay => task.channelDisplay ?? 'running';
