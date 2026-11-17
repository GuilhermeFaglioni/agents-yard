import { describe, expect, it } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { setChief, toggleAlwaysReply } from './actions';
import { channelFixture } from './fixtures';

describe('A2: ações do painel chamam PATCH', () => {
  const calls: unknown[][] = [];
  const api = {
    updateChannel: async (...a: unknown[]) => {
      calls.push(a);
      return channelFixture();
    },
  } as unknown as ChatApi;
  it('liga/desliga "agentes respondem sempre"', async () => {
    await toggleAlwaysReply(
      api,
      'o1',
      channelFixture({ agentsAlwaysReply: false }),
    );
    await toggleAlwaysReply(
      api,
      'o1',
      channelFixture({ agentsAlwaysReply: true }),
    );
    expect(calls[0]).toEqual(['o1', 'c1', { agentsAlwaysReply: true }]);
    expect(calls[1]).toEqual(['o1', 'c1', { agentsAlwaysReply: false }]);
  });
  it('chefe vazio vira null (volta ao Bot do workspace)', async () => {
    await setChief(api, 'o1', 'c1', '');
    await setChief(api, 'o1', 'c1', 'a1');
    expect(calls[2]).toEqual(['o1', 'c1', { chiefAgentId: null }]);
    expect(calls[3]).toEqual(['o1', 'c1', { chiefAgentId: 'a1' }]);
  });
});
