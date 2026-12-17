import { describe, expect, it } from 'bun:test';
import { TeamAvatar, teamLine } from './Assignee';

/** GUI-35 · avatar de time usa as seis cores de linha (DESIGN.md, "Linhas de time"). */
describe('cor de linha do time', () => {
  it('fica entre 1 e 6 e é estável pelo id', () => {
    const ids = Array.from({ length: 60 }, (_, i) => `team-${i}`);
    for (const id of ids) {
      const n = teamLine(id);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(6);
      expect(teamLine(id)).toBe(n);
    }
    expect(new Set(ids.map(teamLine)).size).toBe(6);
  });
  it('o avatar leva a linha em data-line, o nome como rótulo e a inicial', () => {
    const el = TeamAvatar({ id: 't1', name: 'Time Dev' });
    expect(el.props['data-line']).toBe(teamLine('t1'));
    expect(el.props['aria-label']).toBe('Time Dev');
    expect(el.props.children).toBe('D');
  });
});
