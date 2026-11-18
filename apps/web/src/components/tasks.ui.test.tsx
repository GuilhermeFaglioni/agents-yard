import { describe, expect, it } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import { emptyChannelState } from '../chat/reducer';
import i18n from '../i18n';
import { TaskBoard } from '../pages/TasksPage';
import { eventFixture, taskFixture } from '../tasks/fixtures';
import { MessageList } from './MessageList';
import { TaskCard } from './TaskCard';
import { TaskForm } from './TaskForm';
import { TaskPanelView } from './TaskPanel';

const render = (el: React.ReactElement) =>
  renderToString(<I18nextProvider i18n={i18n}>{el}</I18nextProvider>);
const noop = () => {};

describe('passo 4: UI de tarefas', () => {
  it('A2: cartão blocked mostra motivo em alerta e o status', () => {
    const html = render(
      <TaskCard
        task={taskFixture({
          status: 'blocked',
          blocker: { reason: 'Falta a **chave**', needs: 'token', by: 'agent' },
        })}
        onOpen={noop}
      />,
    );
    expect(html).toContain('data-status="blocked"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('<strong>chave</strong>');
    expect(html).toContain('revisor</span>');
    expect(html).toContain('0/2');
  });

  it('A3: painel destaca critério reprovado e mostra a evidência', () => {
    const task = taskFixture({ status: 'in_progress' });
    const events = [
      eventFixture({
        seq: 1,
        kind: 'submitted',
        data: {
          evidence: [
            { criterionId: 'c1', text: 'ok **sim**' },
            { criterionId: 'c2', text: 'faltou' },
          ],
        },
      }),
      eventFixture({
        seq: 2,
        kind: 'rejected',
        data: { reason: 'instalação', failed: ['c2'] },
      }),
    ];
    const html = render(
      <TaskPanelView
        task={task}
        events={events}
        onComment={noop}
        onCancel={noop}
      />,
    );
    expect(html).toContain('data-verdict="failed"');
    expect(html).toContain('data-verdict="passed"');
    expect(html).toContain('<strong>sim</strong>');
    expect(html).toContain(i18n.t('taskCancel'));
  });

  it('A5: tarefa blocked destaca a caixa de comentário; encerrada não tem comentário', () => {
    const blocked = render(
      <TaskPanelView
        task={taskFixture({ status: 'blocked' })}
        events={[]}
        onComment={noop}
        onCancel={noop}
      />,
    );
    expect(blocked).toContain('data-blocked="true"');
    const done = render(
      <TaskPanelView
        task={taskFixture({ status: 'done' })}
        events={[]}
        onComment={noop}
        onCancel={noop}
      />,
    );
    expect(done).not.toContain('ay-taskcomment');
  });

  it('A1: formulário abre com 1 critério e preenchido a partir da mensagem', () => {
    const html = render(
      <TaskForm
        channelId="c1"
        agents={[{ id: 'a1', name: 'Yardie', handle: 'yardie', avatar: null }]}
        initial={{ title: 'Corrigir login', sourceMessageId: 'm1' }}
        onSubmit={async () => {}}
        onClose={noop}
      />,
    );
    expect(html).toContain('value="Corrigir login"');
    expect(html).toContain(i18n.t('taskCriterionN', { n: 1 }));
    expect(html).not.toContain(i18n.t('taskCriterionN', { n: 2 }));
  });

  it('quadro agrupa por coluna', () => {
    const html = render(
      <TaskBoard
        tasks={[
          taskFixture({ id: 'a', status: 'blocked', title: 'Impedida X' }),
          taskFixture({ id: 'b', status: 'done', title: 'Pronta Y' }),
        ]}
        onOpen={noop}
      />,
    );
    expect(html).toContain('Impedida X');
    expect(html).toContain(i18n.t('taskColDone'));
  });

  it('A4: cartão aparece logo após a mensagem system âncora', () => {
    const task = taskFixture();
    const state = {
      ...emptyChannelState,
      tasks: { [task.id]: task },
      messages: [
        {
          id: 'm1',
          channelId: 'c1',
          body: 'Tarefa criada',
          hop: 0,
          createdAt: '2026-01-01T10:00:00.000Z',
          clientId: null,
          author: { kind: 'system' as const },
          runId: null,
          taskId: task.id,
          status: 'sent' as const,
        },
      ],
    };
    const html = render(
      <MessageList
        state={state}
        agents={[]}
        lang="pt-BR"
        onRetry={noop}
        onNearTop={async () => false}
        onDecide={noop}
        onAnswer={noop}
      />,
    );
    expect(html.indexOf('Tarefa criada')).toBeLessThan(
      html.indexOf('task-card'),
    );
  });
});
