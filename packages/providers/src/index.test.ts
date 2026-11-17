import { expect, it } from 'bun:test';
import { providersPackage } from './index';

it('exports the providers package entry point', () =>
  expect(providersPackage).toBe('agents-yard-providers'));
