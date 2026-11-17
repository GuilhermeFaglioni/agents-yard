import { describe, expect, it } from 'bun:test';
import {
  alwaysReplyPatch,
  chiefPatch,
  peopleToAdd,
  topicPatch,
} from './settings';

describe('configurações do canal (lógica pura)', () => {
  it('tópico: só gera PATCH se o usuário editou e mudou', () => {
    expect(topicPatch(null, 'a')).toBeNull();
    expect(topicPatch('a', 'a')).toBeNull();
    expect(topicPatch('b', 'a')).toEqual({ topic: 'b' });
  });
  it('chefe: vazio vira null', () => {
    expect(chiefPatch('')).toEqual({ chiefAgentId: null });
    expect(chiefPatch('a1')).toEqual({ chiefAgentId: 'a1' });
  });
  it('chave: inverte o valor atual', () => {
    expect(alwaysReplyPatch(true)).toEqual({ agentsAlwaysReply: false });
    expect(alwaysReplyPatch(false)).toEqual({ agentsAlwaysReply: true });
  });
  it('pessoas a adicionar: org menos quem já é membro', () => {
    expect(
      peopleToAdd(
        [
          { id: 'u1', name: 'Ana' },
          { id: 'u2', name: 'Bia' },
        ],
        [{ id: 'u1', name: 'Ana' }],
      ),
    ).toEqual([{ id: 'u2', name: 'Bia' }]);
  });
});
