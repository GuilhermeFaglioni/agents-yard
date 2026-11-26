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

/** Verdadeiro quando `value` é uma zona IANA aceita (rejeita o que `resolveTimeZone` trocaria por UTC, exceto o próprio UTC). */
export function isValidTimeZone(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    (resolveTimeZone(value) !== DEFAULT_TIME_ZONE ||
      value.trim().toUpperCase() === 'UTC')
  );
}
