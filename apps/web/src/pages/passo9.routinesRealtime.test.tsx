import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { createFakeChat } from '../chat/fakes';
import type { Realtime, RealtimeHandlers } from '../chat/realtime';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { RoutineDetailView, RoutinesView } from './RoutinesPage';

const { act, cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
/** Linhas de dados de uma tabela ARIA (sem a linha de cabeçalho). */
const dataRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .filter((r) => within(r).queryAllByRole('columnheader').length === 0);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

function live() {
  let handlers: RealtimeHandlers | undefined;
  const realtime: Realtime = {
    connect: (_o, h) => {
      handlers = h;
      return () => {};
    },
  };
  return {
    realtime,
    emit: (event: Parameters<RealtimeHandlers['onEvent']>[0]) =>
      act(() => handlers?.onEvent(event)),
  };
}

describe('A14 · tempo real das rotinas', () => {
  it('routine.updated atualiza a lista (pausa feita em outra aba)', async () => {
    const { realtime, emit } = live();
    const fake = createFakeChat();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // biome-ignore lint/correctness/noComponentHookFactories: componente de teste com o hook de realtime
    const Live = () => {
      useTeamRealtime(realtime, 'o1');
      return (
        <RoutinesView
          api={fake.api}
          orgId="o1"
          isOwner
          onOpenRoutine={() => {}}
        />
      );
    };
    render(
      <Harness qc={qc}>
        <Live />
      </Harness>,
    );
    await screen.findByText('Resumo diário do #geral');
    expect(screen.getAllByText(T('routineStatusPaused')).length).toBe(1);
    await fake.api.pauseRoutine('o1', 'rt1');
    expect(screen.getAllByText(T('routineStatusPaused')).length).toBe(1);
    emit({ type: 'routine.updated', routineId: 'rt1' });
    await screen.findAllByText(T('routineStatusPaused'));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByText(T('routineStatusPaused')).length).toBe(2);
  });

  it('routine.run mostra o novo disparo no histórico do detalhe', async () => {
    const { realtime, emit } = live();
    const fake = createFakeChat();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // biome-ignore lint/correctness/noComponentHookFactories: componente de teste com o hook de realtime
    const Live = () => {
      useTeamRealtime(realtime, 'o1');
      return (
        <RoutineDetailView
          api={fake.api}
          orgId="o1"
          routineId="rt1"
          isOwner
          onBack={() => {}}
          onOpenTask={() => {}}
        />
      );
    };
    render(
      <Harness qc={qc}>
        <Live />
      </Harness>,
    );
    const list = await screen.findByRole('table', {
      name: T('routineTabRuns'),
    });
    expect(dataRows(list).length).toBe(2);
    await fake.api.runRoutine('o1', 'rt1');
    emit({
      type: 'routine.run',
      routineId: 'rt1',
      runId: 'r9',
      taskId: 't_run',
      status: 'created',
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(
      dataRows(await screen.findByRole('table', { name: T('routineTabRuns') }))
        .length,
    ).toBe(3);
  });
});
