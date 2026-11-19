import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { StepsList } from '../components/StepsList';
import { Harness, T } from '../testShell';
import { stepLines } from './steps';
import type { StepDTO } from './types';

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

const s = (over: Partial<StepDTO>): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'memory_updated',
  toolUseId: null,
  name: null,
  summary: 'Atualizou a memória do agente',
  ok: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('passo 7: passos de memória e skill', () => {
  it('stepLines não confunde os novos passos com tool_result', () => {
    const lines = stepLines([
      s({ seq: 1, kind: 'tool_call', name: 'Read', toolUseId: 'a' }),
      s({ seq: 2, data: { mode: 'append', chars: 12 } }),
      s({ seq: 3, kind: 'tool_result', toolUseId: 'a', ok: true }),
      s({
        seq: 4,
        kind: 'team_memory_updated',
        summary: 'Atualizou a memória do time',
        data: { teamId: 't1', mode: 'replace', chars: 5 },
      }),
      s({
        seq: 5,
        kind: 'skill_used',
        summary: 'Usou a skill revisao-pr',
        data: { skillId: 'k1', name: 'revisao-pr' },
      }),
    ]);
    expect(lines.map((l) => [l.kind ?? l.name, l.ok])).toEqual([
      ['Read', true],
      ['memory_updated', true],
      ['team_memory_updated', true],
      ['skill_used', true],
    ]);
  });

  it('o bloco mostra os três passos, sem texto de memória; skill com selo', () => {
    render(
      <Harness shell={false}>
        <StepsList
          active
          steps={[
            s({ seq: 1, data: { mode: 'append', chars: 12 } }),
            s({
              seq: 2,
              kind: 'team_memory_updated',
              data: { teamId: 't1', mode: 'replace', chars: 5 },
            }),
            s({
              seq: 3,
              kind: 'skill_used',
              summary: 'Usou a skill revisao-pr',
              data: { skillId: 'k1', name: 'revisao-pr' },
            }),
          ]}
        />
      </Harness>,
    );
    expect(screen.getByText(T('stepMemoryUpdated'))).toBeTruthy();
    expect(screen.getByText(T('stepTeamMemoryUpdated'))).toBeTruthy();
    expect(screen.getByText('revisao-pr')).toBeTruthy();
    expect(screen.getByText(T('stepSkillTag'))).toBeTruthy();
    expect(screen.getByText(T('stepMemoryMode_append'))).toBeTruthy();
    expect(screen.getByText(T('stepMemoryMode_replace'))).toBeTruthy();
  });
});
