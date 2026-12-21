import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { AgentDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { AgentGoalsTab } from './AgentGoalsTab';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const setup = async (
  over: Partial<ChatApi> = {},
  props: { canManage?: boolean } = {},
  base: ChatApi = createFakeChat().api,
) => {
  const api = { ...base, ...over } as ChatApi;
  const agent = (await api.agents('o1')).find((a) => a.id === 'a3') as AgentDTO;
  render(
    <Harness
      shell={false}
      qc={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <AgentGoalsTab
        api={api}
        orgId="o1"
        agent={agent}
        canManage={props.canManage ?? true}
      />
    </Harness>,
  );
  return api;
};
const ACTIVE = 'Zerar a fila de revisão de PRs.';
const DONE = 'Migrar o deploy para o novo pipeline.';

describe('A7 · lista objetivos ativos e concluídos', () => {
  it('A7: mostra ativos e concluídos em seções separadas, com o concluído esmaecido', async () => {
    await setup();
    const active = await screen.findByText(ACTIVE);
    const done = screen.getByText(DONE);
    expect(screen.getByText(T('goalsActiveTitle'))).toBeTruthy();
    expect(screen.getByText(T('goalsDoneTitle'))).toBeTruthy();
    expect(active.closest('li')?.className).not.toContain('done');
    expect(done.closest('li')?.className).toContain('done');
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map((b) => b.checked)).toEqual([false, true]);
  });
});

describe('A8 · adicionar, concluir e remover chamam a API certa', () => {
  it('A8: adicionar chama createGoal com o texto aparado', async () => {
    const base = createFakeChat().api;
    const createGoal = mock(base.createGoal);
    await setup({ createGoal } as Partial<ChatApi>, {}, base);
    await screen.findByText(ACTIVE);
    fireEvent.change(screen.getByLabelText(T('goalNewLabel')), {
      target: { value: '  Publicar o relatório semanal.  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: T('goalAdd') }));
    await waitFor(() => expect(createGoal).toHaveBeenCalled());
    expect(createGoal.mock.calls[0]?.slice(1)).toEqual([
      'a3',
      'Publicar o relatório semanal.',
    ]);
    expect(
      await screen.findByText('Publicar o relatório semanal.'),
    ).toBeTruthy();
  });

  it('A8: texto vazio ou acima de 500 caracteres desabilita "Adicionar"', async () => {
    await setup();
    await screen.findByText(ACTIVE);
    const add = screen.getByRole('button', {
      name: T('goalAdd'),
    }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    const f = screen.getByLabelText(T('goalNewLabel'));
    fireEvent.change(f, { target: { value: 'x'.repeat(501) } });
    expect(add.disabled).toBe(true);
    fireEvent.change(f, { target: { value: 'x'.repeat(500) } });
    expect(add.disabled).toBe(false);
  });

  it('A8: marcar e reativar chamam updateGoal com o status certo', async () => {
    const base = createFakeChat().api;
    const updateGoal = mock(base.updateGoal);
    await setup({ updateGoal } as Partial<ChatApi>, {}, base);
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: T('goalDone', { text: ACTIVE }),
      }),
    );
    await waitFor(() => expect(updateGoal).toHaveBeenCalledTimes(1));
    expect(updateGoal.mock.calls[0]?.slice(1)).toEqual([
      'a3',
      'g1',
      { status: 'done' },
    ]);
    fireEvent.click(
      await screen.findByRole('checkbox', {
        name: T('goalReopen', { text: DONE }),
      }),
    );
    await waitFor(() => expect(updateGoal).toHaveBeenCalledTimes(2));
    expect(updateGoal.mock.calls[1]?.slice(1)).toEqual([
      'a3',
      'g2',
      { status: 'active' },
    ]);
  });

  it('A8: remover pede confirmação e chama deleteGoal', async () => {
    const base = createFakeChat().api;
    const deleteGoal = mock(base.deleteGoal);
    await setup({ deleteGoal } as Partial<ChatApi>, {}, base);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('goalRemoveAria', { text: ACTIVE }),
      }),
    );
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: T('goalRemoveConfirm'),
      }),
    );
    await waitFor(() => expect(deleteGoal).toHaveBeenCalled());
    expect(deleteGoal.mock.calls[0]?.slice(1)).toEqual(['a3', 'g1']);
    await waitFor(() => expect(screen.queryByText(ACTIVE)).toBeNull());
  });
});

describe('A9 · somente leitura para não-owner', () => {
  it('A9: sem campo de adicionar, checkbox travado e sem remover', async () => {
    await setup({}, { canManage: false });
    await screen.findByText(ACTIVE);
    expect(screen.queryByLabelText(T('goalNewLabel'))).toBeNull();
    expect(screen.queryByRole('button', { name: T('goalAdd') })).toBeNull();
    expect(
      screen.queryByRole('button', { name: (n) => n.startsWith('Remover') }),
    ).toBeNull();
    for (const b of screen.getAllByRole('checkbox') as HTMLInputElement[])
      expect(b.disabled).toBe(true);
    expect(screen.getByText(T('goalsReadOnly'))).toBeTruthy();
  });
});

describe('A10 · estado vazio', () => {
  it('A10: sem objetivos mostra texto útil em PT-BR', async () => {
    await setup({ agentGoals: async () => [] } as Partial<ChatApi>);
    expect(await screen.findByText(T('goalsEmptyTitle'))).toBeTruthy();
    expect(screen.getByText(T('goalsEmptyBody'))).toBeTruthy();
    expect(T('goalsEmptyTitle')).toBe('Nenhum objetivo ainda');
  });
});

describe('A9 · progresso do objetivo (fatia 2)', () => {
  it('A9: owner edita o progresso e a API recebe progress; membro só vê o percentual', async () => {
    const base = createFakeChat().api;
    const updateGoal = mock(base.updateGoal);
    await setup({ updateGoal } as Partial<ChatApi>, {}, base);
    const input = (await screen.findByLabelText(
      T('goalProgressAria', { text: ACTIVE }),
    )) as HTMLInputElement;
    expect(input.type).toBe('number');
    fireEvent.change(input, { target: { value: '60' } });
    await waitFor(() =>
      expect(updateGoal).toHaveBeenCalledWith('o1', 'a3', expect.any(String), {
        progress: 60,
      }),
    );
  });

  it('A9: membro sem permissão vê o percentual como texto, sem campo editável', async () => {
    await setup({}, { canManage: false });
    await screen.findByText(ACTIVE);
    expect(
      screen.queryByLabelText(T('goalProgressAria', { text: ACTIVE })),
    ).toBeNull();
    expect(screen.getAllByText(/%$/).length).toBeGreaterThan(0);
  });
});

describe('A6 · dono por pessoa (fatia 3)', () => {
  it('A6: quem pode gerenciar o agente edita objetivos, mesmo sem ser owner da org', async () => {
    await setup({}, { canManage: true });
    await screen.findByText(ACTIVE);
    expect(screen.getByLabelText(T('goalNewLabel'))).toBeTruthy();
    expect(screen.getByRole('button', { name: T('goalAdd') })).toBeTruthy();
  });
  it('A6: sem canManage, o agente fica somente leitura mesmo para owner da org', async () => {
    await setup({}, { canManage: false });
    await screen.findByText(ACTIVE);
    expect(screen.queryByLabelText(T('goalNewLabel'))).toBeNull();
    expect(screen.getByText(T('goalsReadOnly'))).toBeTruthy();
  });
});
