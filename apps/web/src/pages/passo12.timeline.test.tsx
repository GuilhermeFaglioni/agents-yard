import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import type { ChatApi, RunLogDTO } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { channelReducer, emptyChannelState } from '../chat/reducer';
import type { FollowUpMode, MessageDTO, RunDTO, StepDTO } from '../chat/types';
import { MessageList } from '../components/MessageList';
import { taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { ChannelView } from './ChannelPage';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const at = (s: number) => `2026-01-01T10:00:${String(s).padStart(2, '0')}.000Z`;
const trigger: MessageDTO = {
  id: 't1',
  channelId: 'c1',
  body: 'Rode os testes',
  hop: 0,
  createdAt: at(0),
  clientId: null,
  author: {
    kind: 'member',
    id: 'm1',
    name: 'Ana',
    handle: 'ana',
    avatar: null,
  },
  runId: null,
};
const run = (status: RunDTO['status'], over: Partial<RunDTO> = {}): RunDTO => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 't1',
  status,
  errorCode: status === 'failed' ? 'timeout' : null,
  reason: 'mention',
  ...over,
});
const call = (seq: number, summary = 'Bash: bun test'): StepDTO => ({
  runId: 'r1',
  channelId: 'c1',
  seq,
  kind: 'tool_call',
  toolUseId: `tu${seq}`,
  name: 'Bash',
  summary,
  ok: null,
  createdAt: at(seq),
});
const result = (
  seq: number,
  of: number,
  summary: string,
  ok = true,
): StepDTO => ({
  ...call(seq),
  kind: 'tool_result',
  toolUseId: `tu${of}`,
  name: null,
  summary,
  ok,
});

const mount = (over: Partial<ChatApi> = {}) => {
  const { api, realtime, emit } = createFakeChat();
  const view = render(
    <Harness>
      <ChannelView
        api={{ ...api, ...over } as ChatApi}
        realtime={realtime}
        orgId="o1"
        memberId="m1"
        userName="Ana"
        channelId="c1"
        onOpenTask={() => {}}
      />
    </Harness>,
  );
  return { ...view, emit };
};

describe('GUI-25 · linha do tempo ao vivo no canal', () => {
  it('A7: run rodando sem passos mostra o bloco da run com o esqueleto da linha do tempo', async () => {
    const { container } = mount({
      messages: async () => ({ messages: [trigger], runs: [run('running')] }),
    } as Partial<ChatApi>);
    await waitFor(() =>
      expect(container.querySelector('.ay-tl-skeleton')).toBeTruthy(),
    );
    const article = container
      .querySelector('.ay-tl-skeleton')
      ?.closest('article');
    expect(article?.textContent).toContain('Yardie');
  });

  it('A8: run.step aparece no mesmo bloco do esqueleto, o resultado na mesma linha, e a run done fecha em "N passos"', async () => {
    const { container, emit } = mount({
      messages: async () => ({ messages: [trigger], runs: [run('running')] }),
    } as Partial<ChatApi>);
    await waitFor(() =>
      expect(container.querySelector('.ay-tl-skeleton')).toBeTruthy(),
    );
    const article = container
      .querySelector('.ay-tl-skeleton')
      ?.closest('article');

    act(() => emit({ type: 'run.step', step: call(1) }));
    const item = await waitFor(() => {
      const el = container.querySelector('.ay-tl-item');
      expect(el?.textContent).toContain('$ bun test');
      return el as HTMLElement;
    });
    expect(item.closest('article')).toBe(article as Element);
    expect(container.querySelector('.ay-tl-skeleton')).toBeNull();

    act(() => emit({ type: 'run.step', step: result(2, 1, '42 pass') }));
    await waitFor(() => expect(item.textContent).toContain('42 pass'));
    expect(container.querySelectorAll('.ay-tl-item')).toHaveLength(1);

    act(() =>
      emit({ type: 'run.updated', run: run('done', { updatedAt: at(9) }) }),
    );
    const toggle = await screen.findByRole('button', {
      name: T('stepsCount', { count: 1 }),
    });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('A12: texto em streaming tem o cursor de escrita; o texto final não', async () => {
    const { container, emit } = mount({
      messages: async () => ({ messages: [trigger], runs: [run('running')] }),
    } as Partial<ChatApi>);
    await waitFor(() =>
      expect(container.querySelector('.ay-tl-skeleton')).toBeTruthy(),
    );
    act(() =>
      emit({
        type: 'run.delta',
        runId: 'r1',
        channelId: 'c1',
        text: 'Rodando',
      }),
    );
    await waitFor(() => expect(container.textContent).toContain('Rodando'));
    expect(
      container.querySelector('.ay-caret')?.getAttribute('aria-hidden'),
    ).toBe('true');
    act(() =>
      emit({
        type: 'message.created',
        message: {
          ...trigger,
          id: 'm-final',
          body: 'Pronto',
          createdAt: at(8),
          runId: 'r1',
          author: {
            kind: 'agent',
            id: 'a1',
            name: 'Yardie',
            handle: 'yardie',
            avatar: null,
          },
        },
      }),
    );
    act(() =>
      emit({ type: 'run.updated', run: run('done', { updatedAt: at(9) }) }),
    );
    await waitFor(() => expect(container.textContent).toContain('Pronto'));
    expect(container.querySelector('.ay-caret')).toBeNull();
  });

  it('A11: "Ver log" mostra os passos da run e o erro na mesma linha do tempo', async () => {
    const log: RunLogDTO = {
      errorCode: 'timeout',
      errorMessage: 'demorou demais',
      steps: [
        { seq: 3, code: 'timeout', message: 'demorou demais', retryable: true },
      ],
    };
    const { container } = mount({
      messages: async () => ({
        messages: [trigger],
        runs: [run('failed')],
        steps: [call(1), result(2, 1, '3 fail', false)],
      }),
      runLog: async () => log,
    } as Partial<ChatApi>);
    fireEvent.click(await screen.findByRole('button', { name: T('runLog') }));
    const tl = await waitFor(() => {
      const el = container.querySelector(
        `.ay-run-failure [aria-label="${T('runLogTimeline')}"]`,
      );
      expect(el).toBeTruthy();
      return el as HTMLElement;
    });
    const items = [...tl.querySelectorAll('.ay-tl-item')];
    expect(items[0]?.textContent).toContain('$ bun test');
    expect(items[0]?.textContent).toContain('3 fail');
    expect(items[1]?.textContent).toContain('timeout');
    expect(items[1]?.textContent).toContain('demorou demais');
    expect(tl.querySelectorAll('.entering')).toHaveLength(0);
  });

  it('A11: com transcript (PR #4), "Ver log" mostra o texto e as ferramentas do turno', async () => {
    const { container } = mount({
      messages: async () => ({ messages: [trigger], runs: [run('failed')] }),
      runLog: async () => ({
        errorCode: 'timeout',
        errorMessage: 'demorou demais',
        steps: [],
        transcript: [
          {
            attempt: 1,
            endedAt: null,
            text: 'Vou rodar os testes.',
            tools: [
              {
                name: 'Read',
                input: '{"file_path":"src/app.ts"}',
                ok: true,
                output: 'ok',
              },
            ],
          },
        ],
      }),
    } as Partial<ChatApi>);
    fireEvent.click(await screen.findByRole('button', { name: T('runLog') }));
    await waitFor(() =>
      expect(container.querySelector('.ay-run-failure')?.textContent).toContain(
        'Vou rodar os testes.',
      ),
    );
    const text = container.querySelector('.ay-run-failure')?.textContent ?? '';
    expect(text).toContain('src/app.ts');
    expect(text).toContain('demorou demais');
  });
});

describe('GUI-25 · visibilidade configurada', () => {
  const stateFor = (mode: FollowUpMode) => {
    let s = channelReducer(emptyChannelState, {
      type: 'tasksLoaded',
      tasks: [taskFixture({ followUp: mode })],
    });
    s = channelReducer(s, {
      type: 'loaded',
      messages: [trigger],
      runs: [run('running', { reason: 'task', taskId: 't1' })],
      steps: [call(1)],
    });
    return s;
  };
  const mountList = (mode: FollowUpMode) =>
    render(
      <Harness shell={false}>
        <MessageList
          state={stateFor(mode)}
          agents={[
            { id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null },
          ]}
          lang="pt-BR"
          onRetry={() => {}}
          onNearTop={async () => false}
          onDecide={() => {}}
          onAnswer={() => {}}
        />
      </Harness>,
    );

  it('A10: tarefa em check-ups não mostra a linha do tempo no canal; ao vivo mostra', () => {
    const checkups = mountList('checkups');
    expect(checkups.container.querySelector('.ay-tl-item')).toBeNull();
    checkups.unmount();
    const live = mountList('live');
    expect(live.container.querySelector('.ay-tl-item')?.textContent).toContain(
      '$ bun test',
    );
  });
});
