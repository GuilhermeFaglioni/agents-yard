import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi, MessagesPage } from './api';
import { createChannelStore } from './channelStore';
import type { Realtime, RealtimeHandlers } from './realtime';
import { buildRows } from './rows';
import type {
  ApprovalDTO,
  MessageDTO,
  RunDTO,
  ServerEvent,
  StepDTO,
} from './types';

/** Fatia 06: estado das execuções (sequência real de eventos, via store + realtime falso). */
const agents = [{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }];
const me = { kind: 'member', id: 'u1', name: 'Gui' } as const;
const agentAuthor = {
  kind: 'agent',
  id: 'a1',
  name: 'Yardie',
  handle: 'yardie',
  avatar: null,
} as const;
const at = (s: number) =>
  new Date(Date.parse('2026-01-01T10:00:00.000Z') + s * 1000).toISOString();

const trigger: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'faça isso',
  hop: 0,
  createdAt: at(0),
  clientId: null,
  author: me,
  runId: null,
};
const agentMsg = (id: string, body: string, s: number): MessageDTO => ({
  ...trigger,
  id,
  body,
  hop: 1,
  createdAt: at(s),
  author: agentAuthor,
  runId: 'r1',
});
const run = (status: RunDTO['status'], s: number, over = {}): RunDTO =>
  ({
    id: 'r1',
    agentId: 'a1',
    channelId: 'c1',
    triggerMessageId: 'm1',
    status,
    errorCode: null,
    updatedAt: at(s),
    ...over,
  }) as RunDTO;
const step = (
  seq: number,
  kind: StepDTO['kind'],
  s: number,
  over: Partial<StepDTO> = {},
): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq,
  kind,
  toolUseId: `t${kind === 'tool_call' ? seq : seq - 1}`,
  name: kind === 'tool_call' ? 'Bash' : null,
  summary: kind === 'tool_call' ? 'Bash: ls' : 'ok',
  ok: kind === 'tool_call' ? null : true,
  createdAt: at(s),
  ...over,
});
const approval = (status: ApprovalDTO['status'], s: number): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  title: 'Publicar',
  detail: 'git push',
  status,
  decidedBy: status === 'pending' ? null : { id: 'u1', name: 'Gui' },
  expiresAt: at(9999),
  createdAt: at(s),
});

function fakeClock() {
  let now = 0;
  const jobs = new Map<number, { at: number; fn: () => void }>();
  let n = 0;
  return {
    setTimeout: ((fn: () => void, ms: number) => {
      jobs.set(++n, { at: now + ms, fn });
      return n;
    }) as never,
    clearTimeout: ((id: number) => {
      jobs.delete(id);
    }) as never,
    advance(ms: number) {
      now += ms;
      for (const [id, j] of [...jobs])
        if (j.at <= now) {
          jobs.delete(id);
          j.fn();
        }
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function setup(page: MessagesPage = { messages: [], runs: [] }) {
  const handlers: RealtimeHandlers[] = [];
  const realtime: Realtime = {
    connect(_o, h) {
      handlers.push(h);
      return () => {};
    },
  };
  const clock = fakeClock();
  const store = createChannelStore({
    api: { messages: async () => page } as unknown as ChatApi,
    realtime,
    orgId: 'o1',
    channelId: 'c1',
    author: me,
    clock,
  });
  store.start();
  await tick();
  const emit = (...events: ServerEvent[]) => {
    for (const event of events) handlers[0]?.onEvent(event);
  };
  const rows = () => buildRows(store.getState(), agents, 'pt-BR');
  const agentRows = () =>
    rows().filter((r) => r.message.author.kind === 'agent');
  return { store, emit, clock, rows, agentRows };
}
const msg = (message: MessageDTO): ServerEvent => ({
  type: 'message.created',
  message,
});
const upd = (r: RunDTO): ServerEvent => ({ type: 'run.updated', run: r });
const stp = (s: StepDTO): ServerEvent => ({ type: 'run.step', step: s });
const delta = (text: string): ServerEvent => ({
  type: 'run.delta',
  runId: 'r1',
  channelId: 'c1',
  text,
});
const kinds = (r?: { parts: { kind: string }[] }) =>
  r?.parts.map((p) => p.kind);

describe('A1/R3: sequência real de eventos', () => {
  it('running → passos → delta → message.created → run.updated(done): uma linha, passos acima do texto, done imediato, idle em 3 s', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      stp(step(1, 'tool_call', 2)),
      stp(step(2, 'tool_result', 3)),
      delta('Pron'),
      delta('to.'),
      msg(agentMsg('m2', 'Pronto.', 4)),
    );
    // entre message.created e run.updated(done): sem linha extra vazia
    expect(t.agentRows()).toHaveLength(1);
    t.emit(upd(run('done', 5)));
    const [row, ...rest] = t.agentRows();
    expect(rest).toHaveLength(0);
    expect(kinds(row)).toEqual(['steps', 'text']);
    expect(row?.avatarState).toBe('done');
    expect(t.rows().map((r) => r.key)).toEqual(['m1', 'run:r1']);
    t.clock.advance(3000);
    expect(t.agentRows()).toHaveLength(1);
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
  });

  it('run.updated(done) ANTES de message.created: mesma saída', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      stp(step(1, 'tool_call', 2)),
      upd(run('done', 5)),
    );
    t.emit(msg(agentMsg('m2', 'Pronto.', 4)));
    expect(t.agentRows()).toHaveLength(1);
    expect(kinds(t.agentRows()[0])).toEqual(['steps', 'text']);
    expect(t.agentRows()[0]?.avatarState).toBe('done');
    t.clock.advance(3000);
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
  });

  it('causa do "executando" perpétuo: evento atrasado (running) depois do done expirado não ressuscita a execução', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      msg(agentMsg('m2', 'Pronto.', 4)),
      upd(run('done', 5)),
    );
    t.clock.advance(3500);
    t.emit(upd(run('running', 1)), delta('x'));
    t.emit(upd(run('running', 1, { updatedAt: undefined })));
    expect(t.agentRows()).toHaveLength(1);
    expect(t.agentRows()[0]?.live).toBe(false);
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
    expect(t.agentRows()[0]?.message.body).toBe('Pronto.');
  });

  it('resposta do POST (queued) chegando depois do done também não regride', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      msg(agentMsg('m2', 'Pronto.', 4)),
      upd(run('done', 5)),
    );
    t.clock.advance(5000);
    t.emit(upd(run('queued', 0)));
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
  });
});

describe('A2/R4: pausa e retomada', () => {
  it('passos 1º trecho → texto intermediário → cartão → passos 2º trecho → texto final, sem repetição', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      stp(step(1, 'tool_call', 2)),
      stp(step(2, 'tool_result', 3)),
      stp(step(3, 'tool_call', 4, { toolUseId: 't3' })),
      msg(agentMsg('m2', 'Preciso de aprovação.', 5)),
      { type: 'approval.updated', approval: approval('pending', 6) },
      upd(run('waiting_approval', 7)),
    );
    expect(t.agentRows()[0]?.avatarState).toBe('waiting');
    t.emit(
      { type: 'approval.updated', approval: approval('approved', 6) },
      upd(run('queued', 8)),
      upd(run('running', 9)),
      // o servidor repete o passo pendente após a aprovação (novo seq, mesmo toolUseId)
      stp(step(4, 'tool_call', 10, { toolUseId: 't3' })),
      stp(step(4, 'tool_call', 10, { toolUseId: 't3' })),
      stp(step(5, 'tool_result', 10, { toolUseId: 't3' })),
      stp(step(6, 'tool_call', 11, { toolUseId: 't6' })),
      stp(step(7, 'tool_result', 11, { toolUseId: 't6' })),
      msg(agentMsg('m3', 'Feito.', 12)),
      upd(run('done', 13)),
    );
    const rs = t.agentRows();
    expect(rs).toHaveLength(1);
    // a chamada pendente (t3) e seu resultado ficam no 1º trecho; o 2º trecho traz os passos novos
    expect(kinds(rs[0])).toEqual([
      'steps',
      'text',
      'approval',
      'steps',
      'text',
    ]);
    const texts = rs[0]?.parts
      .filter((p) => p.kind === 'text')
      .map((p) => (p as { body: string }).body);
    expect(texts).toEqual(['Preciso de aprovação.', 'Feito.']);
    const all = rs[0]?.parts.flatMap((p) =>
      p.kind === 'steps' ? p.steps.map((s) => `${s.runId}:${s.seq}`) : [],
    );
    expect(new Set(all).size).toBe(all?.length ?? 0);
    const calls = rs[0]?.parts.flatMap((p) =>
      p.kind === 'steps'
        ? p.steps.filter((s) => s.kind === 'tool_call' && s.toolUseId === 't3')
        : [],
    );
    expect(calls).toHaveLength(1);
  });
});

describe('A3/A4/A5: estado visual do avatar', () => {
  it('A3: done com o último passo falho → blocked 3 s, depois idle', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      stp(step(1, 'tool_call', 2)),
      stp(step(2, 'tool_result', 3, { ok: false })),
      msg(agentMsg('m2', 'Falhou.', 4)),
      upd(run('done', 5)),
    );
    expect(t.agentRows()[0]?.avatarState).toBe('blocked');
    t.clock.advance(3000);
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
  });

  it('A3: failed → blocked 3 s e a mensagem de erro permanece', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('running', 1)),
      upd(run('failed', 2, { errorCode: 'crashed' })),
    );
    expect(t.agentRows()[0]?.avatarState).toBe('blocked');
    t.clock.advance(3000);
    expect(t.agentRows()[0]?.avatarState).toBe('idle');
    expect(t.agentRows()[0]?.errorText).toBeTruthy();
  });

  it('A4: waiting_approval → waiting', async () => {
    const t = await setup();
    t.emit(msg(trigger), upd(run('waiting_approval', 2)));
    expect(t.agentRows()[0]?.avatarState).toBe('waiting');
  });

  it('A5: run.updated antigo depois de um novo não regride', async () => {
    const t = await setup();
    t.emit(
      msg(trigger),
      upd(run('waiting_approval', 5)),
      upd(run('running', 2)),
    );
    expect(t.store.getState().runs.r1?.status).toBe('waiting_approval');
    t.emit(upd(run('running', 6)));
    expect(t.store.getState().runs.r1?.status).toBe('running');
    t.emit(upd(run('queued', 3)));
    expect(t.store.getState().runs.r1?.status).toBe('running');
  });

  it('ponto de status: o avatar idle não é verde por padrão (só done)', () => {
    const css = readFileSync(
      new URL('../../../../packages/ui/src/styles/avatar.css', import.meta.url),
      'utf8',
    );
    const base = /\.ay-avatar \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(base).not.toContain('--sc: var(--ay-ok)');
    expect(css).toMatch(
      /\[data-state="idle"\] \.ay-sig\s*\{[^}]*display:\s*none/,
    );
  });
});

describe('A6/R6: recarga = ao vivo', () => {
  it('loaded com steps/aprovações de execução done produz as mesmas linhas do ao vivo', async () => {
    const live = await setup();
    const steps = [
      step(1, 'tool_call', 2),
      step(2, 'tool_result', 3),
      step(3, 'tool_call', 8, { toolUseId: 't3' }),
      step(4, 'tool_result', 9, { toolUseId: 't3' }),
    ];
    const m2 = agentMsg('m2', 'Preciso de aprovação.', 5);
    const m3 = agentMsg('m3', 'Feito.', 10);
    live.emit(
      msg(trigger),
      upd(run('running', 1)),
      stp(steps[0] as StepDTO),
      stp(steps[1] as StepDTO),
      msg(m2),
      { type: 'approval.updated', approval: approval('pending', 6) },
      upd(run('waiting_approval', 7)),
      { type: 'approval.updated', approval: approval('approved', 6) },
      upd(run('running', 8)),
      stp(steps[2] as StepDTO),
      stp(steps[3] as StepDTO),
      msg(m3),
      upd(run('done', 11)),
    );
    live.clock.advance(3000);

    const reloaded = await setup({
      messages: [trigger, m2, m3],
      runs: [],
      steps,
      approvals: [approval('approved', 6)],
    });
    const strip = (rs: ReturnType<typeof live.rows>) =>
      rs.map((r) => ({
        key: r.key,
        avatar: r.avatarState,
        live: r.live,
        parts: r.parts,
      }));
    expect(strip(reloaded.rows())).toEqual(strip(live.rows()));
    expect(kinds(reloaded.agentRows()[0])).toEqual([
      'steps',
      'text',
      'approval',
      'steps',
      'text',
    ]);
  });
});
