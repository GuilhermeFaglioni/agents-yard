/**
 * Payload cifrado enviado ao navegador (spec passo-12/16, R10). Mesmo contrato de
 * `apps/web/src/sw/notification.ts`: o texto da notificação é montado no service worker.
 */
export type PushKind = 'approval' | 'blocked' | 'done' | 'whatsapp' | 'test';
export type PushLocale = 'pt-BR' | 'en-US';
export type PushPayload = {
  v: 1;
  kind: PushKind;
  tag: string;
  url: string;
  locale: PushLocale;
  agent?: string;
  title?: string;
};

/** Corta em `max` caracteres (por ponto de código) para não levar texto longo à tela bloqueada. */
export function clip(text: string, max = 80): string {
  const chars = Array.from(text.trim());
  return chars.length > max
    ? `${chars.slice(0, max - 1).join('')}…`
    : chars.join('');
}
