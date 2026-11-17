import { expect, it } from 'bun:test';
import { PROTOCOL_VERSION } from './index';

it('starts protocol version one', () => expect(PROTOCOL_VERSION).toBe(1));
