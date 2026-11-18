import { describe, expect, it } from 'bun:test';
import { offlineAgents } from './offline';
import type { RunView } from './reducer';

const run = (id: string, agentId: string, over: Partial<RunView>): RunView => ({
  id,
  agentId,
  channelId: 'c1',
  triggerMessageId: 'm',
  status: 'failed',
  errorCode: 'machine_offline',
  delta: '',
  ...over,
});
const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
];

describe('agente offline (05 §7)', () => {
  it('última execução falhou por máquina offline → offline', () => {
    expect(
      offlineAgents({ runs: { r1: run('r1', 'a1', {}) } }, agents).map(
        (a) => a.id,
      ),
    ).toEqual(['a1']);
  });
  it('execução mais nova que deu certo tira o agente da lista', () => {
    const runs = {
      r1: run('r1', 'a1', {}),
      r2: run('r2', 'a1', { status: 'done', errorCode: null }),
    };
    expect(offlineAgents({ runs }, agents)).toEqual([]);
  });
  it('outro tipo de falha não é offline', () => {
    expect(
      offlineAgents(
        { runs: { r1: run('r1', 'a2', { errorCode: 'timeout' }) } },
        agents,
      ),
    ).toEqual([]);
  });
});
