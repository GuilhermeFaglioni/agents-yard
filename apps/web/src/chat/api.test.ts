import { afterEach, expect, it } from 'bun:test';
import { fetchApi } from './api';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

it('adapts the MemberRef response to the chat members view model', async () => {
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        members: [
          { kind: 'member', id: 'm1', name: 'Ana' },
          {
            kind: 'agent',
            id: 'a1',
            handle: 'reviewer',
            name: 'Reviewer',
            role: 'agent',
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as unknown as typeof fetch;

  expect(await fetchApi.members('org-1', 'channel-1')).toEqual({
    members: [{ id: 'm1', name: 'Ana' }],
    agents: [{ id: 'a1', handle: 'reviewer', name: 'Reviewer', avatar: null }],
  });
});
