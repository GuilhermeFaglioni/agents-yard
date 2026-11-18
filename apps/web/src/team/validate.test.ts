import { describe, expect, it } from 'bun:test';
import { agentFixture } from './fixtures';
import { chiefOptions, MODEL_OPTIONS, validateAgentForm } from './validate';

const ok = {
  name: 'Bolt',
  handle: 'bolt',
  description: '',
  instructions: '',
  model: '',
  effort: '',
};

describe('A1: validação do formulário de agente', () => {
  it('aceita handle minúsculo com números e _', () => {
    expect(validateAgentForm(ok)).toEqual({});
    expect(validateAgentForm({ ...ok, handle: 'dev_2' })).toEqual({});
  });
  it('recusa handle vazio, maiúsculo, com espaço ou curto/longo demais', () => {
    for (const handle of ['', 'Bolt', 'a b', 'a', 'x'.repeat(33), 'é!'])
      expect(validateAgentForm({ ...ok, handle }).handle).toBeDefined();
  });
  it('nome obrigatório; descrição até 280', () => {
    expect(validateAgentForm({ ...ok, name: ' ' }).name).toBeDefined();
    expect(
      validateAgentForm({ ...ok, description: 'x'.repeat(281) }).description,
    ).toBeDefined();
  });
  it('modelos oferecidos (§7)', () => {
    expect(MODEL_OPTIONS).toEqual([
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
      'claude-opus-5-5',
    ]);
  });
});

describe('A2: chefe só entre agentes membros', () => {
  const bolt = agentFixture();
  const yardie = agentFixture({
    id: 'a2',
    handle: 'yardie',
    role: 'workspace_bot',
  });
  const outro = agentFixture({ id: 'a3', handle: 'outro' });
  it('lista só os membros', () => {
    const r = chiefOptions([bolt, yardie, outro], ['a1', 'a2']);
    expect(r.map((a) => a.id)).toEqual(['a1', 'a2']);
  });
});

import { suggestHandle } from './validate';

describe('suggestHandle', () => {
  it('tira acento, troca separadores por _ e respeita o formato do handle', () => {
    expect(suggestHandle('Renato Augusto')).toBe('renato_augusto');
    expect(suggestHandle('  Léo-Ação!! ')).toBe('leo_acao');
    expect(suggestHandle('').length).toBe(0);
    expect(suggestHandle('x'.repeat(50))).toHaveLength(32);
  });
});
