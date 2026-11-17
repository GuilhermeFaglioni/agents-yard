import type { StepDTO } from './types';

export type StepLine = {
  seq: number;
  name: string | null;
  summary: string;
  /** null: ainda rodando (sem resultado). */
  ok: boolean | null;
};

/** Junta cada `tool_call` ao próximo `tool_result` ainda sem par (execução sequencial do CLI). */
export function stepLines(steps: StepDTO[]): StepLine[] {
  const lines: StepLine[] = [];
  const open: StepLine[] = [];
  for (const s of steps) {
    if (s.kind === 'tool_call') {
      const line = { seq: s.seq, name: s.name, summary: s.summary, ok: null };
      lines.push(line);
      open.push(line);
    } else {
      const line = open.shift();
      if (line) line.ok = s.ok ?? true;
    }
  }
  return lines;
}
