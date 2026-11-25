import { describe, expect, it } from 'bun:test';
import { ApiError } from '../chat/api';
import { apiErrorKey, ruleErrorKey } from './errors';

describe('passo 9 fix-web · códigos de erro da API viram chaves de i18n', () => {
  it('regras: 403 → ruleForbidden, 409 rule_limit → ruleLimitReached, resto → ruleFailed', () => {
    expect(ruleErrorKey(new ApiError(403, 'forbidden'))).toBe('ruleForbidden');
    expect(ruleErrorKey(new ApiError(409, 'rule_limit'))).toBe(
      'ruleLimitReached',
    );
    expect(ruleErrorKey(new ApiError(500))).toBe('ruleFailed');
    expect(ruleErrorKey(new Error('x'))).toBe('ruleFailed');
  });

  it('genérico: código conhecido → apiErr_<código>; desconhecido → apiErr_unknown', () => {
    expect(apiErrorKey(new ApiError(413, 'too_large'))).toBe(
      'apiErr_too_large',
    );
    expect(
      apiErrorKey(new ApiError(400, 'invalid_body', 'Invalid skill')),
    ).toBe('apiErr_invalid_body');
    expect(apiErrorKey(new ApiError(418, 'xyz'))).toBe('apiErr_unknown');
    expect(apiErrorKey(new Error('x'))).toBe('apiErr_unknown');
  });
});
