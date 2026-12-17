import type { RunLogDTO } from './api';
import { type StepLine, stepLines } from './steps';
import type { StepDTO } from './types';

/** GUI-25: quantos passos a linha do tempo mostra antes de colapsar os anteriores. */
export const TIMELINE_VISIBLE = 8;

type Result = { ok: boolean | null; result: string | null };
export type FileAction = 'read' | 'write' | 'edit' | 'search';

/** Um passo da linha do tempo do agente (ao vivo no canal ou no log da falha). */
export type TimelineItem =
  | { key: string; kind: 'text'; text: string }
  | ({ key: string; kind: 'command'; command: string } & Result)
  | ({ key: string; kind: 'file'; action: FileAction; path: string } & Result)
  | ({ key: string; kind: 'tool'; name: string; input: string } & Result)
  | { key: string; kind: 'step'; line: StepLine }
  | { key: string; kind: 'error'; code: string | null; message: string | null };

const FILE_ACTIONS: Record<string, FileAction> = {
  Read: 'read',
  Write: 'write',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Glob: 'search',
  Grep: 'search',
};

/** `mcp__github__search_issues` → `search_issues`. */
const shortName = (name: string) => name.split('__').at(-1) || name;

const firstLine = (v: string | null) =>
  v === null ? null : (v.split(/\r?\n/, 1)[0] ?? '').slice(0, 200).trimEnd();

/** Item de uma chamada de ferramenta, já com o detalhe (comando, caminho ou entrada) separado do nome. */
function toolItem(
  key: string,
  name: string,
  detail: string,
  res: Result,
): TimelineItem {
  if (name === 'Bash') return { key, kind: 'command', command: detail, ...res };
  const action = FILE_ACTIONS[name];
  if (action) return { key, kind: 'file', action, path: detail, ...res };
  return { key, kind: 'tool', name: shortName(name), input: detail, ...res };
}

/** O resumo do passo é "Bash: cmd" ou "Nome detalhe" (`formatStepSummary` do engine). */
const detailOf = (name: string, summary: string) =>
  name === 'Bash'
    ? summary.replace(/^Bash: /, '')
    : summary.startsWith(`${name} `)
      ? summary.slice(name.length + 1)
      : summary === name
        ? ''
        : summary;

/**
 * Passos da run → itens: uma linha por chamada, com o resultado (pareado pela `toolUseId`, ou com a
 * primeira chamada sem par) na mesma linha; passos especiais mantêm o rótulo de `stepLines`.
 */
export function timelineFromSteps(steps: StepDTO[]): TimelineItem[] {
  const results = new Map<number, Result>();
  const byId = new Map<string, number>();
  const open: number[] = [];
  for (const s of steps) {
    if (s.kind === 'tool_call') {
      results.set(s.seq, { ok: null, result: null });
      if (s.toolUseId) byId.set(s.toolUseId, s.seq);
      else open.push(s.seq);
    } else if (s.kind === 'tool_result') {
      const seq = s.toolUseId ? byId.get(s.toolUseId) : open.shift();
      if (seq !== undefined)
        results.set(seq, { ok: s.ok ?? true, result: s.summary || null });
    }
  }
  const special = new Map(stepLines(steps).map((l) => [l.seq, l]));
  const items: TimelineItem[] = [];
  for (const s of steps) {
    const key = `step:${s.seq}`;
    if (s.kind === 'tool_call') {
      const name = s.name ?? '';
      items.push(
        toolItem(
          key,
          name,
          detailOf(name, s.summary),
          results.get(s.seq) ?? { ok: null, result: null },
        ),
      );
    } else if (s.kind !== 'tool_result' && s.kind !== 'silent') {
      const line = special.get(s.seq);
      if (line) items.push({ key, kind: 'step', line });
    }
  }
  return items;
}

/** Entrada da transcrição (JSON cortado) → o detalhe que o resumo do engine também usaria. */
function inputDetail(input: string): string {
  try {
    const v = JSON.parse(input) as Record<string, unknown> | null;
    const d =
      v && typeof v === 'object'
        ? (v.command ?? v.file_path ?? v.path ?? v.pattern ?? v.question)
        : undefined;
    if (typeof d === 'string') return d;
  } catch {
    // entrada cortada: mostra o texto cru
  }
  return input.length > 200 ? `${input.slice(0, 200)}…` : input;
}

/**
 * Log da falha → itens. Com `transcript` (PR #4), o texto e as ferramentas de cada turno; sem ele, os
 * passos da run já carregados no canal. Depois, os erros (um por tentativa, ou o erro da run).
 */
export function timelineFromLog(
  log: RunLogDTO,
  steps: StepDTO[],
): TimelineItem[] {
  const items: TimelineItem[] = log.transcript?.length
    ? log.transcript.flatMap((turn, t) => {
        const out: TimelineItem[] = [];
        if (turn.text)
          out.push({ key: `turn:${t}:text`, kind: 'text', text: turn.text });
        turn.tools.forEach((tool, i) => {
          out.push(
            toolItem(
              `turn:${t}:tool:${i}`,
              tool.name,
              inputDetail(tool.input),
              {
                ok: tool.ok,
                result: firstLine(tool.output),
              },
            ),
          );
        });
        return out;
      })
    : timelineFromSteps(steps);
  if (log.steps.length > 0)
    for (const e of log.steps)
      items.push({
        key: `error:${e.seq}`,
        kind: 'error',
        code: e.code,
        message: e.message,
      });
  else if (log.errorCode || log.errorMessage)
    items.push({
      key: 'error:run',
      kind: 'error',
      code: log.errorCode,
      message: log.errorMessage,
    });
  return items;
}
