import type { StepDTO } from './types';

export type StepLine = {
  seq: number;
  name: string | null;
  summary: string;
  /** null: ainda rodando (sem resultado). */
  ok: boolean | null;
  kind?: StepDTO['kind'];
  agent?: string | null;
  task?: string | null;
  /** `message_sent`: destino e conversa para o link. */
  to?: string | null;
  targetChannelId?: string | null;
  /** Passos de memória/skill: só modo, contagem e nome (nunca o texto). */
  data?: Record<string, unknown> | undefined;
  /** Passo 10: evidência (`screenshot`). */
  runId?: string;
  evidenceId?: string | null;
  hidden?: boolean;
};

/**
 * Junta cada `tool_result` ao seu `tool_call` pelo `toolUseId` (chamadas podem ser paralelas e
 * terminar fora de ordem). Sem `toolUseId`, cai para o primeiro `tool_call` ainda sem par.
 */
export function stepLines(steps: StepDTO[]): StepLine[] {
  const lines: StepLine[] = [];
  const byId = new Map<string, StepLine>();
  const open: StepLine[] = [];
  for (const s of steps) {
    if (s.kind === 'delegate') {
      const m = /^Delegou (?:a )?@(\S+?):\s*(.*)$/s.exec(s.summary);
      lines.push({
        seq: s.seq,
        name: 'delegate',
        summary: s.summary,
        ok: true,
        kind: 'delegate',
        agent: s.agent ?? m?.[1] ?? null,
        task: s.task ?? m?.[2] ?? null,
      });
    } else if (s.kind === 'message_sent') {
      lines.push({
        seq: s.seq,
        name: 'message_sent',
        summary: s.summary,
        ok: s.ok ?? true,
        kind: 'message_sent',
        to: s.to ?? null,
        targetChannelId: s.targetChannelId ?? null,
      });
    } else if (
      s.kind === 'memory_updated' ||
      s.kind === 'team_memory_updated' ||
      s.kind === 'skill_used'
    ) {
      lines.push({
        seq: s.seq,
        name: s.kind,
        summary: s.summary,
        ok: s.ok ?? true,
        kind: s.kind,
        data: s.data,
      });
    } else if (s.kind === 'screenshot') {
      lines.push({
        seq: s.seq,
        name: 'screenshot',
        summary: s.summary,
        ok: s.ok ?? true,
        kind: 'screenshot',
        data: s.data,
        runId: s.runId,
        evidenceId: s.evidenceId ?? null,
        hidden: s.hidden === true,
      });
    } else if (s.kind === 'final') {
      lines.push({
        seq: s.seq,
        name: 'final',
        summary: s.summary,
        ok: s.ok ?? true,
        kind: 'final',
      });
    } else if (s.kind === 'tool_call') {
      const line: StepLine = {
        seq: s.seq,
        name: s.name,
        summary: s.summary,
        ok: null,
      };
      lines.push(line);
      if (s.toolUseId) byId.set(s.toolUseId, line);
      else open.push(line);
    } else {
      const line = s.toolUseId ? byId.get(s.toolUseId) : open.shift();
      if (line) line.ok = s.ok ?? true;
    }
  }
  return lines;
}
