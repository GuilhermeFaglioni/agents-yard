import { describe, expect, it } from 'bun:test';
import { resolveTimeZone } from './timezone';

describe('resolveTimeZone', () => {
  it('mantém zonas IANA válidas', () => {
    expect(resolveTimeZone('America/Sao_Paulo')).toBe('America/Sao_Paulo');
    expect(resolveTimeZone('UTC')).toBe('UTC');
  });
  it('cai em UTC para vazio, não-texto ou zona desconhecida', () => {
    for (const bad of [undefined, null, '', '  ', 42, 'Mars/Olympus', 'GMT+3x'])
      expect(resolveTimeZone(bad)).toBe('UTC');
  });
});
