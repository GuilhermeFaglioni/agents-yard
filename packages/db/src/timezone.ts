/** Fuso padrão quando nada válido foi informado (mesmo default da coluna `organizations.timezone`). */
export const DEFAULT_TIME_ZONE = 'UTC';

/** Devolve a zona IANA canônica de `value`; vazio, não-texto, deslocamentos (`+03:00`) e zonas desconhecidas viram UTC. */
export function resolveTimeZone(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TIME_ZONE;
  const zone = value.trim();
  if (!zone || /^[+-]/.test(zone)) return DEFAULT_TIME_ZONE;
  try {
    return (
      new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions()
        .timeZone || DEFAULT_TIME_ZONE
    );
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** Verdadeiro quando `value` é texto não vazio, o Intl aceita como zona e não é um deslocamento (`+03:00`). */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const zone = value.trim();
  if (!zone || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
