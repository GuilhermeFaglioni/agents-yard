import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { MessageDTO, RunDTO } from '../chat/types';
import { eventFixture, taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { TaskPanel } from './TaskPanel';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const apiFor = (over: Partial<ChatApi> = {}): ChatApi =>
  ({ ...createFakeChat().api, ...over }) as ChatApi;
const mount = (
  api: ChatApi,
  props: Partial<Parameters<typeof TaskPanel>[0]> = {},
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) =>
  render(
    <Harness shell={false} qc={qc}>
      <TaskPanel
        api={api}
        orgId="o1"
        taskId="t1"
        view="details"
        memberId="m1"
        onOpenTask={() => {}}
        {...props}
      />
    </Harness>,
  );
const detailOf = (
  over: Parameters<typeof taskFixture>[0] = {},
  extra = {},
) => ({
  task: taskFixture({ status: 'in_progress', ...over }),
  events: [eventFixture({ seq: 1, kind: 'created' })],
  ...extra,
});

describe('permissões das ações do painel', () => {
  it('"Cancelar tarefa" só para criador ou dono', async () => {
    const api = apiFor({ task: async () => detailOf() });
    const a = mount(api, { memberId: 'outro' });
    await screen.findByLabelText(T('taskComment'));
    expect(screen.queryByText(T('taskCancel'))).toBeNull();
    a.unmount();
    const b = mount(api, { memberId: 'm1' }); // criador
    expect(await screen.findByText(T('taskCancel'))).toBeTruthy();
    b.unmount();
    mount(api, { memberId: 'outro', isOwner: true });
    expect(await screen.findByText(T('taskCancel'))).toBeTruthy();
  });

  it('"Mover para revisão"/"Concluir" só em in_progress', async () => {
    for (const status of ['open', 'blocked', 'in_review'] as const) {
      const api = apiFor({
        task: async () =>
          detailOf({
            status,
            assignee: { kind: 'member', id: 'm1', name: 'Ana' },
          }),
      });
      const r = mount(api, { isOwner: true });
      await screen.findByLabelText(
        T(status === 'blocked' ? 'taskCommentBlocked' : 'taskComment'),
      );
      expect(screen.queryByText(T('taskReview'))).toBeNull();
      expect(screen.queryByText(T('taskComplete'))).toBeNull();
      r.unmount();
    }
    const api = apiFor({
      task: async () =>
        detailOf({ assignee: { kind: 'member', id: 'm1', name: 'Ana' } }),
    });
    mount(api, { isOwner: true });
    expect(await screen.findByText(T('taskReview'))).toBeTruthy();
    expect(screen.getByText(T('taskComplete'))).toBeTruthy();
  });
});

describe('formulários do painel: erro preserva o texto', () => {
  it('comentário: erro mantém o texto; sucesso limpa', async () => {
    let fail = true;
    const commentTask = mock(async () => {
      if (fail) throw new ApiError(500, 'boom');
      return taskFixture();
    });
    mount(apiFor({ task: async () => detailOf(), commentTask }));
    const box = (await screen.findByLabelText(
      T('taskComment'),
    )) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'meu comentário' } });
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(commentTask).toHaveBeenCalledTimes(1));
    await screen.findByRole('alert');
    expect(box.value).toBe('meu comentário');
    fail = false;
    fireEvent.submit(box.closest('form') as HTMLFormElement);
    await waitFor(() => expect(box.value).toBe(''));
  });

  it('subtarefa: erro mantém o título; sucesso limpa e invalida ["tasks", orgId]', async () => {
    let fail = true;
    const createTask = mock(async () => {
      if (fail) throw new ApiError(400, 'invalid_body');
      return taskFixture();
    });
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const inval = mock(qc.invalidateQueries.bind(qc));
    qc.invalidateQueries = inval as typeof qc.invalidateQueries;
    mount(apiFor({ task: async () => detailOf(), createTask }), {}, qc);
    const input = (await screen.findByLabelText(
      T('taskSubtaskAdd'),
    )) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Subtarefa X' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(createTask).toHaveBeenCalledTimes(1));
    await screen.findByRole('alert');
    expect(input.value).toBe('Subtarefa X');
    fail = false;
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(input.value).toBe(''));
    expect(
      inval.mock.calls.some(
        (c) =>
          JSON.stringify((c[0] as { queryKey: unknown }).queryKey) ===
          '["tasks","o1"]',
      ),
    ).toBe(true);
  });
});

describe('atividade hidratada do GET /tasks/:id', () => {
  const msg = {
    id: 'mm1',
    channelId: '',
    body: 'Abri o PR com a correção',
    hop: 0,
    createdAt: '2026-01-01T10:00:05.000Z',
    clientId: null,
    author: {
      kind: 'agent',
      id: 'a2',
      name: 'Revisor',
      handle: 'revisor',
      avatar: null,
    },
    runId: 'r1',
    taskId: 't1',
  } as unknown as MessageDTO;
  const run = (status: RunDTO['status']): RunDTO => ({
    id: 'r1',
    agentId: 'a2',
    channelId: '',
    triggerMessageId: 'x',
    status,
    errorCode: null,
    taskId: 't1',
  });

  it('mostra mensagens do agente e a execução ao vivo vindas do detalhe', async () => {
    mount(
      apiFor({
        task: async () =>
          detailOf({}, { messages: [msg], runs: [run('waiting_agents')] }),
      }),
      { view: 'activity' },
    );
    expect(await screen.findByText('Abri o PR com a correção')).toBeTruthy();
    expect(
      await screen.findByText(
        new RegExp(T('taskActivityRunStatus_waiting_agents')),
      ),
    ).toBeTruthy();
  });

  it('tolera a ausência de messages/runs', async () => {
    mount(apiFor({ task: async () => ({ ...detailOf(), events: [] }) }), {
      view: 'activity',
    });
    expect(await screen.findByText(T('taskActivityEmpty'))).toBeTruthy();
  });
});
