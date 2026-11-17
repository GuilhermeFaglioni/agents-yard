import { describe, expect, it } from 'bun:test';
import i18n from '../i18n';
import type { ChannelAgent } from './api';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, ServerEvent, StepDTO } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Revisor', handle: 'revisor', avatar: null },
];
const t = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const msg = (
  id: string,
  at: number,
  runId: string | null,
  body: string,
  agent: [string, string] = ['a1', 'yardie'],
): MessageDTO => ({
  id,
  channelId: 'c1',
  body,
  hop: 0,
  createdAt: t(at),
  clientId: null,
  author: runId
    ? {
        kind: 'agent',
        id: agent[0],
        name: agent[1],
        handle: agent[1],
        avatar: null,
      }
    : { kind: 'member', id: 'u1', name: 'Gui' },
  runId,
});
const run = (over: Partial<RunDTO>): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status: 'running',
  errorCode: null,
  reason: 'chief',
  ...over,
});
const child = (status: RunDTO['status']): RunDTO =>
  run({
    id: 'c1r',
    agentId: 'a2',
    parentRunId: 'r1',
    reason: 'mention',
    status,
  });
const step = (over: Partial<StepDTO>): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'tool_call',
  toolUseId: 't1',
  name: 'Bash',
  summary: 'ls',
  ok: null,
  createdAt: t(1),
  ...over,
});

// Sequência real: mãe running → delegate → filha queued → mensagem intermediária → waiting_agents
// → filha running/deltas → filha message + done → mãe queued/running → mãe silent done.
const events: ServerEvent[] = [
  { type: 'message.created', message: msg('m1', 0, null, 'revise') },
  { type: 'run.updated', run: run({}) },
  {
    type: 'run.step',
    step: step({
      seq: 1,
      kind: 'delegate',
      toolUseId: null,
      name: null,
      agent: 'revisor',
      childRunId: 'c1r',
      createdAt: t(1),
    }),
  },
  { type: 'run.updated', run: child('queued') },
  { type: 'message.created', message: msg('m2', 2, 'r1', 'Pedi ao revisor') },
  { type: 'run.updated', run: run({ status: 'waiting_agents' }) },
  { type: 'run.updated', run: child('running') },
  { type: 'run.delta', runId: 'c1r', channelId: 'c1', text: 'Analis' },
  {
    type: 'message.created',
    message: msg('m3', 5, 'c1r', 'ok', ['a2', 'revisor']),
  },
  { type: 'run.updated', run: child('done') },
  { type: 'run.updated', run: run({ status: 'queued' }) },
  { type: 'run.updated', run: run({ status: 'running' }) },
  {
    type: 'run.step',
    step: step({
      seq: 2,
      kind: 'silent',
      toolUseId: null,
      name: null,
      createdAt: t(8),
    }),
  },
  { type: 'run.updated', run: run({ status: 'done' }) },
];
const upTo = (n: number) =>
  events
    .slice(0, n)
    .reduce(
      (s, event) => channelReducer(s, { type: 'event', event }),
      emptyChannelState,
    );
const rowsOf = (s: ReturnType<typeof upTo>) => buildRows(s, agents, 'pt-BR');

describe('fatia 08: ordem estável', () => {
  it('filha vazia nunca vai acima do bloco da mãe; posições relativas nunca mudam', () => {
    let prev: string[] = [];
    for (let n = 1; n <= events.length; n++) {
      const keys = rowsOf(upTo(n)).map((r) => r.key);
      const common = prev.filter((k) => keys.includes(k));
      expect(keys.filter((k) => common.includes(k))).toEqual(common);
      const i = keys.indexOf('run:c1r');
      if (i >= 0) expect(i).toBeGreaterThan(keys.indexOf('run:r1'));
      prev = keys;
    }
    expect(prev).toEqual(
      ['m1', 'run:r1', 'run:c1r', 'run:r1:cont'].slice(0, 3),
    );
  });

  it('logo após o delegate a filha queued aparece depois da mãe', () => {
    expect(rowsOf(upTo(4)).map((r) => r.key)).toEqual([
      'm1',
      'run:r1',
      'run:c1r',
    ]);
  });

  it('recarga (loaded) tem a mesma ordem do ao vivo', () => {
    const loaded = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [
        msg('m1', 0, null, 'revise'),
        msg('m2', 2, 'r1', 'Pedi ao revisor'),
        msg('m3', 5, 'c1r', 'ok', ['a2', 'revisor']),
      ],
      runs: [run({ status: 'done' }), child('done')],
      steps: [
        step({
          seq: 1,
          kind: 'delegate',
          toolUseId: null,
          name: null,
          agent: 'revisor',
          childRunId: 'c1r',
          createdAt: t(1),
        }),
      ],
    });
    const done = upTo(events.length);
    expect(rowsOf(loaded).map((r) => r.key)).toEqual(
      rowsOf(done).map((r) => r.key),
    );
  });

  it('filhas ficam na ordem de criação (delegate), mesmo com conteúdo invertido', () => {
    const a2 = { id: 'a3', name: 'Bolt', handle: 'bolt', avatar: null };
    const s = [
      { type: 'message.created', message: msg('m1', 0, null, 'x') },
      { type: 'run.updated', run: run({ status: 'waiting_agents' }) },
      { type: 'run.updated', run: { ...child('running'), id: 'cA' } },
      {
        type: 'run.updated',
        run: { ...child('running'), id: 'cB', agentId: 'a3' },
      },
      {
        type: 'message.created',
        message: msg('mB', 3, 'cB', 'B', ['a3', 'bolt']),
      },
      {
        type: 'message.created',
        message: msg('mA', 4, 'cA', 'A', ['a2', 'revisor']),
      },
    ] as ServerEvent[];
    const st = s.reduce(
      (acc, event) => channelReducer(acc, { type: 'event', event }),
      emptyChannelState,
    );
    expect(buildRows(st, [...agents, a2], 'pt-BR').map((r) => r.key)).toEqual([
      'm1',
      'run:r1',
      'run:cA',
      'run:cB',
    ]);
  });
});

describe('fatia 08: bloco vazio vira linha de atividade', () => {
  it('filha queued/running sem conteúdo: activity, sem partes', () => {
    for (const n of [4, 7]) {
      const r = rowsOf(upTo(n)).find((x) => x.key === 'run:c1r');
      expect(r?.activity).toBe(true);
      expect(r?.parts).toEqual([]);
    }
  });
  it('com delta ou mensagem deixa de ser atividade', () => {
    expect(rowsOf(upTo(8)).find((x) => x.key === 'run:c1r')?.activity).toBe(
      false,
    );
    expect(rowsOf(upTo(9)).find((x) => x.key === 'run:c1r')?.activity).toBe(
      false,
    );
  });
  it('continuação da mãe (queued/running) é atividade; some no silêncio', () => {
    for (const n of [11, 12]) {
      const rows = rowsOf(upTo(n));
      expect(rows.at(-1)?.key).toBe('run:r1:cont');
      expect(rows.at(-1)?.activity).toBe(true);
    }
    expect(rowsOf(upTo(14)).map((r) => r.key)).toEqual([
      'm1',
      'run:r1',
      'run:c1r',
    ]);
  });
  it('execução normal sem nada visível ainda é atividade', () => {
    const r = rowsOf(upTo(2)).find((x) => x.key === 'run:r1');
    expect(r?.activity).toBe(true);
  });
});

describe('fatia 08: estados do avatar na delegação', () => {
  it('mãe waiting_agents = waiting; filha running = running; nada contraditório', () => {
    const rows = rowsOf(upTo(7));
    expect(rows.find((r) => r.key === 'run:r1')?.avatarState).toBe('waiting');
    expect(rows.find((r) => r.key === 'run:c1r')?.avatarState).toBe('running');
  });
  it('após filha terminar e mãe retomar, o bloco anterior da mãe não anima', () => {
    const rows = rowsOf(upTo(12));
    const head = rows.find((r) => r.key === 'run:r1');
    expect(head?.avatarState).toBe('idle');
    expect(head?.live).toBe(false);
    expect(rows.find((r) => r.key === 'run:r1:cont')?.avatarState).toBe(
      'running',
    );
  });
  it('mãe nunca anima enquanto aguarda as filhas', () => {
    for (let n = 6; n <= 9; n++) {
      const head = rowsOf(upTo(n)).find((r) => r.key === 'run:r1');
      expect(head?.avatarState).toBe('waiting');
    }
  });
});

describe('fatia 08: i18n sem escape duplo', () => {
  it('aspas normais no passo de delegação', () => {
    const out = i18n.t('stepDelegated', {
      handle: 'revisor',
      task: 'O Dev pediu: "fazer <b>x</b> & y"',
    });
    expect(out).toContain('"fazer <b>x</b> & y"');
    expect(out).not.toContain('&quot;');
    expect(out).not.toContain('&amp;');
  });
});
