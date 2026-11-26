import { ApiError } from '../chat/api';

/** Zonas IANA para o select de fuso: as do runtime, mais UTC e `current` (mesmo que o runtime não o liste), sem repetição e em ordem. */
export function timeZoneOptions(current?: string): string[] {
  let zones: string[] = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  return [...new Set([...zones, 'UTC', ...(current ? [current] : [])])].sort();
}

/** Fuso do navegador (IANA), ou `undefined` se o runtime não informar. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** Chave de i18n do erro ao salvar o fuso; a mensagem inglesa do servidor não vai à tela. */
export function settingsTimezoneErrorKey(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return 'settingsTimezoneErrForbidden';
    if (e.status === 400 || e.code === 'invalid_body')
      return 'settingsTimezoneErrInvalid';
  }
  return 'settingsTimezoneErrGeneric';
}
