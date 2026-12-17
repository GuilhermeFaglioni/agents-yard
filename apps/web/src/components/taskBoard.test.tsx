import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { taskFixture } from '../tasks/fixtures';
import { TaskBoard } from './TaskBoard';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
const wrap = (el: React.ReactElement) => (
  <I18nextProvider i18n={i18n}>{el}</I18nextProvider>
);
const T = (k: string, o: Record<string, unknown> = {}) =>
  i18n.t(k, o) as string;

const team = { kind: 'team', id: 'tm1', name: 'Time Dev' } as const;
const tasks = [
  taskFixture({ id: 'a', title: 'Landing', status: 'in_progress' }),
  taskFixture({
    id: 'b',
    title: 'Otimizar imagens',
    status: 'open',
    parentTaskId: 'a',
    progress: { done: 0, total: 1 },
  }),
  taskFixture({ id: 'c', title: 'PR do checkout', status: 'in_review' }),
  taskFixture({
    id: 'd',
    title: 'Deploy',
    status: 'blocked',
    blocker: { reason: 'Sem chave SSH', needs: '', by: 'agent' },
  }),
  taskFixture({ id: 'e', title: 'Checklist', status: 'done', assignee: team }),
  taskFixture({
    id: 'f',
    title: 'Mãe com filha impedida',
    status: 'in_progress',
    hasBlockedChild: true,
    progress: { done: 1, total: 3 },
  }),
];
const base = {
  tasks,
  selectedId: null,
  onSelect: () => {},
  isVerifying: () => false,
};

describe('R1/A1: quadro por status', () => {
  it('4 colunas com contagem; "open" conta como em andamento', () => {
    render(wrap(<TaskBoard {...base} view="status" />));
    const col = (k: string) => screen.getByRole('region', { name: T(k) });
    expect(
      within(col('taskColInProgress')).getAllByRole('button'),
    ).toHaveLength(3);
    expect(within(col('taskColInReview')).getAllByRole('button')).toHaveLength(
      1,
    );
    expect(within(col('taskColBlocked')).getAllByRole('button')).toHaveLength(
      1,
    );
    expect(within(col('taskColDone')).getAllByRole('button')).toHaveLength(1);
  });
  it('subtarefa mostra a trilha da mãe; mãe mostra feitas/total das subtarefas e "com impedimento"', () => {
    render(wrap(<TaskBoard {...base} view="status" />));
    expect(screen.getByText('↳ Landing')).toBeTruthy();
    expect(screen.getByText(/· 1\/3/)).toBeTruthy();
    expect(screen.getByText(T('taskChildBlocked'))).toBeTruthy();
  });
  it('impedida mostra o motivo; verificando é um selo do cartão em revisão', () => {
    render(
      wrap(
        <TaskBoard {...base} view="status" isVerifying={(t) => t.id === 'c'} />,
      ),
    );
    expect(screen.getByText(/Sem chave SSH/)).toBeTruthy();
    expect(screen.getByText(T('taskVerifying'))).toBeTruthy();
  });
  it('clicar marca o cartão (aria-pressed) e chama onSelect sem alterar o conteúdo', () => {
    const onSelect = mock((_: string) => {});
    const { rerender } = render(
      wrap(<TaskBoard {...base} view="status" onSelect={onSelect} />),
    );
    const find = () =>
      screen
        .getAllByTestId('board-card')
        .find((c) => c.textContent?.startsWith('Landing')) as HTMLElement;
    const card = find();
    const before = card.textContent;
    fireEvent.click(card);
    expect(onSelect).toHaveBeenCalledWith('a');
    rerender(
      wrap(
        <TaskBoard
          {...base}
          view="status"
          onSelect={onSelect}
          selectedId="a"
        />,
      ),
    );
    const picked = find();
    expect(picked.getAttribute('aria-pressed')).toBe('true');
    expect(picked.textContent).toBe(before);
  });
  it('coluna vazia mostra "Nenhuma tarefa"; carregando mostra skeleton, nunca vazio', () => {
    const { unmount } = render(
      wrap(<TaskBoard {...base} tasks={[]} view="status" />),
    );
    expect(screen.getAllByText(T('taskColEmpty'))).toHaveLength(4);
    unmount();
    render(wrap(<TaskBoard {...base} tasks={[]} view="status" loading />));
    expect(document.querySelectorAll('.ay-skel').length).toBeGreaterThan(0);
    expect(screen.queryByText(T('taskColEmpty'))).toBeNull();
  });
  it('cada coluna tem corpo com rolagem própria', () => {
    render(wrap(<TaskBoard {...base} view="status" />));
    expect(document.querySelectorAll('.ay-colm-b')).toHaveLength(4);
  });
});

describe('R1: quadro por responsável', () => {
  it('uma coluna por agente/time/pessoa com a contagem', () => {
    render(wrap(<TaskBoard {...base} view="assignee" />));
    expect(screen.getByRole('region', { name: 'Revisor' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Time Dev' })).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Time Dev' })).getAllByRole(
        'button',
      ),
    ).toHaveLength(1);
    // por responsável o status vira selo em todo cartão
    expect(screen.getAllByText(T('taskStatusInProgress')).length).toBe(3);
  });
});
