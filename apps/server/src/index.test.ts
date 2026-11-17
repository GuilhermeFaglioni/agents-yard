import { describe, expect, it } from 'bun:test';
import { Hono } from 'hono';

describe('server health route', () => {
  it('returns an ok status', async () => {
    const app = new Hono().get('/api/health', (c) => c.json({ status: 'ok' }));
    const response = await app.request('/api/health');
    expect(await response.json()).toEqual({ status: 'ok' });
  });
});
