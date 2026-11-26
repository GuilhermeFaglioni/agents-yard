import { describe, expect, it } from 'bun:test';
import { isValidTimeZone, resolveTimeZone } from './timezone';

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

describe('isValidTimeZone', () => {
  it('aceita o que o Intl aceita, com espaços e caixa variada', () => {
    for (const ok of ['America/Sao_Paulo', ' UTC ', 'utc', 'GMT', 'Etc/UTC'])
      expect(isValidTimeZone(ok)).toBe(true);
  });
  it('rejeita deslocamentos, lixo e não-texto', () => {
    for (const bad of ['+03:00', 'GMT+3x', '', '  ', 42, null, undefined])
      expect(isValidTimeZone(bad)).toBe(false);
  });
});
