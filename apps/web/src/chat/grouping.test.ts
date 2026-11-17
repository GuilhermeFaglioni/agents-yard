import { describe, expect, it } from 'bun:test';
import { groupMessages } from './grouping';
import type { ChatMessage } from './reducer';

const m = (id: string, authorId: string, at: string): ChatMessage => ({
  id,
  channelId: 'c1',
  body: id,
  hop: 0,
  createdAt: `2026-01-01T${at}.000Z`,
  clientId: null,
  author: { kind: 'member', id: authorId, name: authorId },
  runId: null,
  status: 'sent',
});

describe('agrupamento', () => {
  it('A4: mesmo autor em até 5 min agrupa', () => {
    const g = groupMessages([m('1', 'a', '10:00:00'), m('2', 'a', '10:05:00')]);
    expect(g).toHaveLength(1);
    expect(g[0]?.messages).toHaveLength(2);
  });
  it('A4: outro autor quebra o grupo', () => {
    const g = groupMessages([m('1', 'a', '10:00:00'), m('2', 'b', '10:00:30')]);
    expect(g).toHaveLength(2);
  });
  it('A4: intervalo maior que 5 min quebra o grupo', () => {
    const g = groupMessages([m('1', 'a', '10:00:00'), m('2', 'a', '10:05:01')]);
    expect(g).toHaveLength(2);
  });
});
