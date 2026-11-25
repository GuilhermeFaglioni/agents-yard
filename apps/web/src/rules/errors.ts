import { ApiError } from '../chat/api';

/** Chave de i18n do aviso de uma falha em regras: 403 → sem permissão, 409 `rule_limit` → teto de 50. */
export function ruleErrorKey(
  e: unknown,
): 'ruleForbidden' | 'ruleLimitReached' | 'ruleFailed' {
  if (e instanceof ApiError) {
    if (e.status === 403) return 'ruleForbidden';
    if (e.code === 'rule_limit') return 'ruleLimitReached';
  }
  return 'ruleFailed';
}

const KNOWN = new Set(['invalid_body', 'too_large', 'not_found', 'forbidden']);

/**
 * Chave de i18n (`apiErr_<código>`) para um erro da API: a mensagem do servidor (`detail`) é em inglês e
 * não vai para a tela. Código desconhecido cai em `apiErr_unknown`.
 */
export function apiErrorKey(e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  return `apiErr_${code && KNOWN.has(code) ? code : 'unknown'}`;
}
