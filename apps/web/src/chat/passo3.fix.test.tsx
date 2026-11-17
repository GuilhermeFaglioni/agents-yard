import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { MessageList } from '../components/MessageList';
import { StepsList } from '../components/StepsList';
import i18n from '../i18n';
import type { ChannelAgent } from './api';
import { channelReducer, emptyChannelState } from './reducer';
import { buildRows } from './rows';
import type { MessageDTO, RunDTO, StepDTO } from './types';

const agents: ChannelAgent[] = [
  { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
  { id: 'a2', name: 'Bolt', handle: 'bolt', avatar: null },
];
const person: MessageDTO = {
  id: 'm1',
  channelId: 'c1',
  body: 'oi',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: { kind: 'member', id: 'u1', name: 'Gui' },
  runId: null,
};
const run = (o: Partial<RunDTO>): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 'm1',
  status: 'done',
  errorCode: null,
  ...o,
});
const step = (o: Partial<StepDTO>): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq: 1,
  kind: 'tool_call',
  toolUseId: 't1',
  name: 'mcp__yard__stay_silent',
  summary: 'stay_silent',
  ok: null,
  createdAt: '2026-01-01T10:00:01.000Z',
  ...o,
});
// formato real: o tool_result vem com name null
const silentPair = [
  step({}),
  step({ seq: 2, kind: 'tool_result', name: null, ok: true }),
];
const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);

describe('fix 1: silêncio/delegate ocultos', () => {
  it('ao vivo: tool_result name null pareado não aparece', () => {
    const s = [
      { type: 'message.created' as const, message: person },
      { type: 'run.updated' as const, run: run({}) },
      ...silentPair.map((st) => ({ type: 'run.step' as const, step: st })),
    ].reduce(
      (a, event) => channelReducer(a, { type: 'event', event }),
      emptyChannelState,
    );
    expect(buildRows(s, agents, 'pt-BR').some((r) => r.runId === 'r1')).toBe(
      false,
    );
  });
  it('recarga (loaded) sem run: sem bloco órfão "…"', () => {
    const s = channelReducer(emptyChannelState, {
      type: 'loaded',
      messages: [person],
      runs: [],
      steps: silentPair,
    } as never);
    const rows = buildRows(s, agents, 'pt-BR');
    expect(rows.length).toBe(1);
    expect(
      rows.some(
        (r) =>
          r.message.author.kind === 'agent' && r.message.author.name === '…',
      ),
    ).toBe(false);
  });
  it('mcp__yard__delegate oculto, passo delegate fica', () => {
    const s = [
      { type: 'message.created' as const, message: person },
      { type: 'run.updated' as const, run: run({ status: 'running' }) },
      {
        type: 'run.step' as const,
        step: step({ toolUseId: 'd', name: 'mcp__yard__delegate' }),
      },
      {
        type: 'run.step' as const,
        step: step({
          seq: 2,
          kind: 'tool_result',
          toolUseId: 'd',
          name: null,
        }),
      },
      {
        type: 'run.step' as const,
        step: step({
          seq: 3,
          kind: 'delegate',
          toolUseId: null,
          name: null,
          agent: 'bolt',
          task: 'revise',
          summary: 'Delegou a @bolt: revise',
        }),
      },
    ].reduce(
      (a, event) => channelReducer(a, { type: 'event', event }),
      emptyChannelState,
    );
    const row = buildRows(s, agents, 'pt-BR').find((r) => r.runId === 'r1');
    const all = row?.parts.flatMap((p) => (p.kind === 'steps' ? p.steps : []));
    expect(all?.map((x) => x.seq)).toEqual([3]);
  });
});

describe('fix 3: passo delegate', () => {
  const d = (o: Partial<StepDTO>) =>
    step({
      kind: 'delegate',
      toolUseId: null,
      name: null,
      summary: 'Delegou a @bolt: revise o PR',
      ...o,
    });
  it('usa agent/task', () => {
    const html = render(
      <StepsList steps={[d({ agent: 'bolt', task: 'revise o PR' })]} active />,
    );
    expect(html).toContain('Delegou a @bolt: revise o PR');
  });
  it('sem agent/task extrai do summary (com e sem "a")', () => {
    expect(render(<StepsList steps={[d({})]} active />)).toContain(
      'Delegou a @bolt: revise o PR',
    );
    expect(
      render(
        <StepsList steps={[d({ summary: 'Delegou @bolt: faça x' })]} active />,
      ),
    ).toContain('Delegou a @bolt: faça x');
  });
});

describe('fix 2: selo com mãe fora do canal', () => {
  it('MessageList mostra "pedido por @mãe" e "aguardando @x"', () => {
    const wb: ChannelAgent = {
      id: 'wb',
      name: 'WB',
      handle: 'bot',
      avatar: null,
    };
    const all = [...agents, wb];
    const evs = [
      { type: 'message.created' as const, message: person },
      {
        type: 'run.updated' as const,
        run: run({ id: 'r0', agentId: 'wb', status: 'waiting_agents' }),
      },
      {
        type: 'run.updated' as const,
        run: run({
          id: 'r2',
          agentId: 'a2',
          status: 'running',
          parentRunId: 'r0',
        }),
      },
    ].reduce(
      (a, event) => channelReducer(a, { type: 'event', event }),
      emptyChannelState,
    );
    const html = render(
      <MessageList
        state={evs}
        agents={all}
        lang="pt-BR"
        onRetry={() => {}}
        onNearTop={async () => false}
        onDecide={(() => {}) as never}
        onAnswer={(() => {}) as never}
      />,
    );
    expect(html).toContain('pedido por @bot');
    expect(html).toContain('aguardando');
    expect(html).toContain('@bolt');
  });
});
