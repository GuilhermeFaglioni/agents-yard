import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { taskFixture } from '../tasks/fixtures';
import { usePendingCount } from '../tasks/usePending';
import { Harness, T } from '../testShell';
import { TasksView } from './TasksPage';

const { cleanup, fireEvent, render, renderHook, waitFor, within } =
  await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);
const base = () => createFakeChat().api;
const el = (api: ChatApi, openId?: string) => (
  <Harness qc={qc}>
    <TasksView
      api={api}
      orgId="o1"
      memberId="m1"
      isOwner
      openId={openId}
      onOpen={() => {}}
    />
  </Harness>
);
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const panelOpen = () =>
  document.querySelector('.ay-app')?.getAttribute('data-panel');

describe('TasksView: seleção depois do mount', () => {
  it('abre o painel quando openId muda após o mount', async () => {
    const api = base();
    const { rerender } = render(el(api));
    await screen.findByText('Landing do site');
    expect(panelOpen()).toBe('false');
    rerender(el(api, 't1'));
    await waitFor(() => expect(panelOpen()).toBe('true'));
    expect(await screen.findByRole('tabpanel')).toBeTruthy();
  });
});

describe('minhas pendências excluem done/canceled no cliente', () => {
  const mixed = [
    taskFixture({ id: 'p1', title: 'Aberta', status: 'blocked' }),
    taskFixture({ id: 'p2', title: 'Feita', status: 'done' }),
    taskFixture({ id: 'p3', title: 'Cancelada', status: 'canceled' }),
  ];
  it('filtro "Minhas pendências" não mostra encerradas', async () => {
    const api = { ...base(), tasks: async () => mixed } as ChatApi;
    render(el(api));
    fireEvent.click(
      await screen.findByRole('tab', { name: T('tasksFilterMine') }),
    );
    await screen.findByText('Aberta');
    expect(screen.queryByText('Feita')).toBeNull();
    expect(screen.queryByText('Cancelada')).toBeNull();
  });
  it('badge da lateral não conta encerradas', async () => {
    const api = { ...base(), tasks: async () => mixed } as ChatApi;
    const { result } = renderHook(() => usePendingCount(api, 'o1'), {
      wrapper: ({ children }) => (
        <Harness shell={false}>{children as React.ReactElement}</Harness>
      ),
    });
    await waitFor(() => expect(result.current).toBe(1));
  });
});
