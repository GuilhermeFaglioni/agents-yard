import { describe, expect, it } from 'bun:test';
import { ApiError } from '../chat/api';
import {
  formatRemaining,
  isExpiring,
  parseAppInput,
  parseDomainInput,
  remainingSeconds,
  resetErrorKey,
  screenErrorKey,
} from './model';

describe('A34 · entradas da aba', () => {
  it('A34: domínio em minúsculas, sem esquema, porta, caminho nem espaços', () => {
    expect(
      parseDomainInput(' HTTPS://Noticias.Exemplo.com:8080/a/b?x=1 '),
    ).toEqual({
      ok: true,
      domain: 'noticias.exemplo.com',
    });
    expect(parseDomainInput('exemplo.org')).toEqual({
      ok: true,
      domain: 'exemplo.org',
    });
  });
  it('A34: recusa vazio, sem ponto, com espaço ou caracteres inválidos', () => {
    expect(parseDomainInput('   ')).toEqual({ ok: false, error: 'empty' });
    for (const bad of [
      'com',
      'a b.com',
      'exe mplo.com',
      '-x.com',
      'a..com',
      'a@b.com',
    ])
      expect(parseDomainInput(bad)).toEqual({ ok: false, error: 'invalid' });
  });
  it('A34: app por nome conhecido ou por bundle id; nome desconhecido pede o bundle id', () => {
    expect(parseAppInput('Notas')).toEqual({
      ok: true,
      bundleId: 'com.apple.Notes',
      name: 'Notas',
    });
    expect(parseAppInput('com.apple.TextEdit')).toEqual({
      ok: true,
      bundleId: 'com.apple.TextEdit',
      name: 'TextEdit',
    });
    expect(parseAppInput('')).toEqual({ ok: false, error: 'empty' });
    expect(parseAppInput('App Qualquer')).toEqual({
      ok: false,
      error: 'unknown',
    });
  });
});

describe('A39 · tempo restante', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z');
  const at = (s: number) => new Date(now + s * 1000).toISOString();
  it('A39: restante em segundos; sem prazo (até o fim da execução) é null', () => {
    expect(remainingSeconds(at(90), now)).toBe(90);
    expect(remainingSeconds(undefined, now)).toBeNull();
    expect(remainingSeconds(at(-5), now)).toBe(0);
  });
  it('A39: "expirando" só entre 1 e 60 s', () => {
    expect(isExpiring(at(61), now)).toBe(false);
    expect(isExpiring(at(60), now)).toBe(true);
    expect(isExpiring(at(1), now)).toBe(true);
    expect(isExpiring(at(0), now)).toBe(false);
    expect(isExpiring(undefined, now)).toBe(false);
  });
  it('A39: formato curto', () => {
    expect(formatRemaining(720)).toBe('12 min');
    expect(formatRemaining(45)).toBe('45 s');
    expect(formatRemaining(3600)).toBe('1 h');
  });
});

describe('A35/A36 · erros da API viram chaves de texto', () => {
  it('A36: controle e parada', () => {
    expect(screenErrorKey(new ApiError(409, 'screen_control_taken'))).toBe(
      'scrErr_taken',
    );
    expect(screenErrorKey(new ApiError(403, 'not_owner_or_starter'))).toBe(
      'scrErr_forbidden',
    );
    expect(screenErrorKey(new ApiError(404, 'screen_not_found'))).toBe(
      'scrErr_gone',
    );
    expect(screenErrorKey(new Error('x'))).toBe('scrErr_failed');
  });
  it('A35: limpeza de perfil', () => {
    expect(resetErrorKey('browser_session_active')).toBe(
      'bdErr_browser_session_active',
    );
    expect(resetErrorKey('runner_offline')).toBe('bdErr_runner_offline');
    expect(resetErrorKey('reset_in_progress')).toBe('bdErr_reset_in_progress');
    expect(resetErrorKey('session_active')).toBe(
      'bdErr_browser_session_active',
    );
    expect(resetErrorKey('nope')).toBe('bdErr_failed');
    expect(resetErrorKey(undefined)).toBe('bdErr_failed');
  });
});
