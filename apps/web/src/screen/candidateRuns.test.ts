import { describe, expect, it } from 'bun:test';
import type { RunDTO } from '../chat/types';
import { screenCandidateRunIds } from './useActiveScreenRun';

const run = (id: string, status: RunDTO['status']) =>
  ({ id, status }) as RunDTO;

describe('A36 · execuções candidatas à aba Tela', () => {
  it('A36: inclui execuções "done" (a sessão pode sobreviver ao turno), mais novas primeiro', () => {
    const ids = screenCandidateRunIds({
      a: run('a', 'done'),
      c: run('c', 'running'),
      b: run('b', 'failed'),
    });
    expect(ids).toEqual(['c', 'b', 'a']);
  });
  it('A36: limita às 5 mais novas', () => {
    const runs = Object.fromEntries(
      'abcdefgh'.split('').map((id) => [id, run(id, 'done')]),
    );
    expect(screenCandidateRunIds(runs)).toEqual(['h', 'g', 'f', 'e', 'd']);
  });
});
