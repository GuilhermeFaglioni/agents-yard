import { expect, it } from 'bun:test';
import { enginePackage } from './index';

it('exports the engine package entry point', () =>
  expect(enginePackage).toBe('agents-yard-engine'));
