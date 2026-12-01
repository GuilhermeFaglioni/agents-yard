import { ApiError } from '../chat/api';

export type DomainParse =
  | { ok: true; domain: string }
  | { ok: false; error: 'empty' | 'invalid' };

/** Normaliza o domínio digitado: minúsculas, sem esquema, porta, caminho ou query. */
export function parseDomainInput(raw: string): DomainParse {
  const text = raw.trim().toLowerCase();
  if (!text) return { ok: false, error: 'empty' };
  if (/\s/.test(text)) return { ok: false, error: 'invalid' };
  const host = text
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '');
  const ok =
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(
      host,
    );
  return ok ? { ok: true, domain: host } : { ok: false, error: 'invalid' };
}

const KNOWN_APPS: Record<string, { bundleId: string; name: string }> = {
  notas: { bundleId: 'com.apple.Notes', name: 'Notas' },
  notes: { bundleId: 'com.apple.Notes', name: 'Notas' },
  calculadora: { bundleId: 'com.apple.calculator', name: 'Calculadora' },
  calculator: { bundleId: 'com.apple.calculator', name: 'Calculadora' },
  textedit: { bundleId: 'com.apple.TextEdit', name: 'TextEdit' },
  safari: { bundleId: 'com.apple.Safari', name: 'Safari' },
  calendário: { bundleId: 'com.apple.iCal', name: 'Calendário' },
  calendario: { bundleId: 'com.apple.iCal', name: 'Calendário' },
  lembretes: { bundleId: 'com.apple.reminders', name: 'Lembretes' },
  pages: { bundleId: 'com.apple.iWork.Pages', name: 'Pages' },
};

export type AppParse =
  | { ok: true; bundleId: string; name: string }
  | { ok: false; error: 'empty' | 'unknown' };

export function parseAppInput(raw: string): AppParse {
  const text = raw.trim();
  if (!text) return { ok: false, error: 'empty' };
  const known = KNOWN_APPS[text.toLowerCase()];
  if (known) return { ok: true, ...known };
  if (/^[A-Za-z0-9][A-Za-z0-9-]*(\.[A-Za-z0-9][A-Za-z0-9-]*)+$/.test(text))
    return { ok: true, bundleId: text, name: text.split('.').pop() ?? text };
  return { ok: false, error: 'unknown' };
}

export function remainingSeconds(
  expiresAt: string | undefined,
  now: number,
): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000));
}
export function isExpiring(expiresAt: string | undefined, now: number) {
  const s = remainingSeconds(expiresAt, now);
  return s !== null && s > 0 && s <= 60;
}
export function formatRemaining(sec: number): string {
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.round(sec / 3600)} h`;
}

const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : undefined);

export function screenErrorKey(e: unknown): string {
  switch (codeOf(e)) {
    case 'screen_control_taken':
      return 'scrErr_taken';
    case 'not_owner_or_starter':
      return 'scrErr_forbidden';
    case 'screen_not_found':
      return 'scrErr_gone';
    default:
      return 'scrErr_failed';
  }
}

export function resetErrorKey(code: string | undefined): string {
  switch (code) {
    case 'browser_session_active':
    case 'session_active':
      return 'bdErr_browser_session_active';
    case 'runner_offline':
      return 'bdErr_runner_offline';
    case 'reset_in_progress':
      return 'bdErr_reset_in_progress';
    default:
      return 'bdErr_failed';
  }
}

export { codeOf };
