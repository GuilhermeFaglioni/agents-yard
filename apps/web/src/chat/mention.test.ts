import { describe, expect, it } from 'bun:test';
import { pressEnter, suggestMentions } from './mention';

const agents = [
  { id: 'a1', name: 'Yardie', handle: 'yardie' },
  { id: 'a2', name: 'Bolt', handle: 'bolt' },
];

describe('menção no compositor', () => {
  it('A5: "@ya" sugere yardie', () => {
    const r = suggestMentions('oi @ya', 6, agents);
    expect(r?.map((a) => a.handle)).toEqual(['yardie']);
  });
  it('A5: sem @ no cursor não há sugestão', () => {
    expect(suggestMentions('oi ya', 5, agents)).toBeNull();
    expect(suggestMentions('a@ya', 4, agents)).toBeNull();
  });
  it('A5: Enter na sugestão insere "@yardie "', () => {
    const r = pressEnter({
      text: 'oi @ya',
      caret: 6,
      agents,
      shift: false,
      active: 0,
    });
    expect(r).toEqual({ kind: 'insert', text: 'oi @yardie ', caret: 11 });
  });
  it('A5: Enter fora da sugestão envia', () => {
    const r = pressEnter({
      text: 'oi',
      caret: 2,
      agents,
      shift: false,
      active: 0,
    });
    expect(r).toEqual({ kind: 'send' });
  });
  it('A5: Shift+Enter quebra linha (não envia)', () => {
    const r = pressEnter({
      text: 'oi',
      caret: 2,
      agents,
      shift: true,
      active: 0,
    });
    expect(r).toEqual({ kind: 'newline' });
  });
});
