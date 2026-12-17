import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

type Props = Parameters<typeof AgentsView>[0];
const mount = (api: ChatApi, over: Partial<Props> = {}) =>
  render(
    <Harness
      qc={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AgentsView
        api={api}
        orgId="o1"
        isOwner
        tab={'agents' as AgentsTab}
        onTab={() => {}}
        onSelect={() => {}}
        onOpenTask={() => {}}
        {...over}
      />
    </Harness>,
  );
const newOrg = (withAgents: boolean) => {
  const api = createFakeChat().api;
  return {
    ...api,
    tasks: async () => [],
    ...(withAgents ? {} : { agents: async () => [] }),
  } as ChatApi;
};
const guide = () => screen.findByRole('region', { name: T('guideTitle') });
const stops = (g: HTMLElement) =>
  within(
    within(g).getByRole('list', { name: T('guideStopsLabel') }),
  ).getAllByRole('listitem');

describe('GUI-27: guia de primeiro uso', () => {
  it('A10: org sem agentes nem tarefas: 4 paradas, a 1 é a atual e abre o seletor de templates', async () => {
    mount(newOrg(false));
    const g = await guide();
    const items = stops(g);
    expect(items).toHaveLength(4);
    for (const [i, key] of [
      'guideStep1Title',
      'guideStep2Title',
      'guideStep3Title',
      'guideStep4Title',
    ].entries())
      expect(within(items[i] as HTMLElement).getByText(T(key))).toBeTruthy();
    expect(items[0]?.getAttribute('aria-current')).toBe('step');
    expect(items[1]?.getAttribute('aria-current')).toBeNull();
    fireEvent.click(
      within(g).getByRole('button', { name: T('guideStep1Action') }),
    );
    expect(
      await screen.findByRole('dialog', { name: T('tplModalTitle') }),
    ).toBeTruthy();
  });

  it('A10: só o bot do workspace (seed) não conta como agente criado: a parada 1 segue atual', async () => {
    const api = createFakeChat().api;
    const all = await api.agents('o1');
    mount({
      ...api,
      tasks: async () => [],
      agents: async () => all.filter((a) => a.role === 'workspace_bot'),
    } as ChatApi);
    const g = await guide();
    await screen.findAllByTestId('agent-card');
    expect(stops(g)[0]?.getAttribute('aria-current')).toBe('step');
  });

  it('A10: com agentes, a parada 1 está feita e a 2 é a atual; as ações levam a canal e tarefas', async () => {
    const onOpenChannels = mock(() => {});
    const onOpenTasks = mock(() => {});
    mount(newOrg(true), { onOpenChannels, onOpenTasks });
    const g = await guide();
    await waitFor(() =>
      expect(stops(g)[1]?.getAttribute('aria-current')).toBe('step'),
    );
    const items = stops(g);
    expect(items[0]?.getAttribute('aria-current')).toBeNull();
    expect(
      within(items[0] as HTMLElement).getByText(T('guideDone')),
    ).toBeTruthy();
    fireEvent.click(
      within(g).getByRole('button', { name: T('guideStep2Action') }),
    );
    fireEvent.click(
      within(g).getByRole('button', { name: T('guideStep3Action') }),
    );
    fireEvent.click(
      within(g).getByRole('button', { name: T('guideStep4Action') }),
    );
    expect(onOpenChannels).toHaveBeenCalledTimes(2);
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
  });

  it('A10: dispensar esconde e continua escondido ao montar de novo; org com tarefas não mostra', async () => {
    const first = mount(newOrg(true));
    const g = await guide();
    fireEvent.click(within(g).getByRole('button', { name: T('guideDismiss') }));
    await waitFor(() =>
      expect(
        screen.queryByRole('region', { name: T('guideTitle') }),
      ).toBeNull(),
    );
    first.unmount();
    mount(newOrg(true));
    await screen.findAllByTestId('agent-card');
    expect(screen.queryByRole('region', { name: T('guideTitle') })).toBeNull();
    cleanup();
    localStorage.clear();
    mount(createFakeChat().api);
    await screen.findAllByTestId('agent-card');
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('region', { name: T('guideTitle') })).toBeNull();
  });

  it('A10: quem não é dono vê que o dono cria os agentes, sem botão de template', async () => {
    mount(newOrg(false), { isOwner: false });
    const g = await guide();
    expect(within(g).getByText(T('guideStep1Member'))).toBeTruthy();
    expect(
      within(g).queryByRole('button', { name: T('guideStep1Action') }),
    ).toBeNull();
  });
});
