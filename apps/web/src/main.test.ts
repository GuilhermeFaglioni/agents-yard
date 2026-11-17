import { expect, it } from 'bun:test';
import i18n from './i18n';

it('uses Brazilian Portuguese as the fallback language', () =>
  expect(i18n.options.fallbackLng).toEqual(['pt-BR']));
