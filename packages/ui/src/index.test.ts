import { expect, it } from 'bun:test';
import { uiPackage } from './index';

it('exports the shared UI package entry point', () =>
  expect(uiPackage).toBe('agents-yard-ui'));
