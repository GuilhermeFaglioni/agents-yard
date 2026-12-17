import { expect, it } from 'bun:test';
import { extractHosts, unmentionedHosts } from './url-guard';

it('A1: extractHosts normaliza maiúsculas e www., sem repetição', () => {
  expect(
    extractHosts(
      'open https://WWW.Exemplo.com/x && curl http://api.outro.io:8080/y https://exemplo.com/z',
    ),
  ).toEqual(['exemplo.com', 'api.outro.io']);
  expect(extractHosts('npm test')).toEqual([]);
});

it('A1: unmentionedHosts considera host citado sem URL e ignora maiúsculas', () => {
  expect(
    unmentionedHosts(
      ['exemplo.com', 'outro-site.com'],
      ['Abra EXEMPLO.com por favor'],
    ),
  ).toEqual(['outro-site.com']);
  expect(unmentionedHosts(['exemplo.com'], ['veja www.exemplo.com'])).toEqual(
    [],
  );
  expect(unmentionedHosts([], ['qualquer'])).toEqual([]);
  expect(unmentionedHosts(['a.com'], [])).toEqual(['a.com']);
});
