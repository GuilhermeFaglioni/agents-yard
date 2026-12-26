import { describe, expect, it } from 'bun:test';
import { ApiError } from '../chat/api';
import { settingsTimezoneErrorKey, timeZoneOptions } from './timezones';

describe('timeZoneOptions', () => {
  it('lista zonas IANA ordenadas, com UTC e o fuso atual mesmo se o runtime não o listar', () => {
    const list = timeZoneOptions('Etc/Custom');
    expect(list).toContain('America/Sao_Paulo');
    expect(list).toContain('UTC');
    expect(list).toContain('Etc/Custom');
    expect(new Set(list).size).toBe(list.length);
    expect(list.slice(0, -1).every((z, i) => z <= (list[i + 1] ?? z))).toBe(
      true,
    );
  });
});

describe('settingsTimezoneErrorKey', () => {
  it('mapeia falhas da API para chaves de i18n', () => {
    expect(settingsTimezoneErrorKey(new ApiError(403, 'not_owner'))).toBe(
      'settingsTimezoneErrForbidden',
    );
    expect(settingsTimezoneErrorKey(new ApiError(400, 'invalid_body'))).toBe(
      'settingsTimezoneErrInvalid',
    );
    expect(settingsTimezoneErrorKey(new ApiError(500))).toBe(
      'settingsTimezoneErrGeneric',
    );
    expect(settingsTimezoneErrorKey(new Error('x'))).toBe(
      'settingsTimezoneErrGeneric',
    );
  });
});
