import { expect, it } from 'bun:test';
import config from './vite.config';

it('R11: proxies API websocket upgrades to the server', () => {
  expect(config.server?.proxy?.['/hooks']).toEqual({
    target: 'http://localhost:3000',
  });
  expect(config.server?.proxy?.['/api']).toEqual({
    target: 'http://localhost:3000',
    ws: true,
  });
});
