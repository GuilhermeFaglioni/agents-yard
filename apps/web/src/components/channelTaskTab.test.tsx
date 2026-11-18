import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { createFakeChat } from '../chat/fakes';
import { eventFixture, taskFixture } from '../tasks/fixtures';
import { Harness, T } from '../testShell';
import { TaskTab } from './ChannelPanel';

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

describe('R4: aba "Tarefa" do painel do canal com critérios e evidência reais', () => {
  it('sem tarefa escolhida mostra a dica', () => {
    render(
      <Harness shell={false}>
        <TaskTab
          api={createFakeChat().api}
          orgId="o1"
          task={undefined}
          onOpenFull={() => {}}
        />
      </Harness>,
    );
    expect(screen.getByText(T('taskPanelEmpty'))).toBeTruthy();
  });
  it('carrega o detalhe e mostra o veredito e a evidência de cada critério', async () => {
    const task = taskFixture({ status: 'in_review' });
    const api = {
      ...createFakeChat().api,
      task: async () => ({
        task,
        events: [
          eventFixture({
            seq: 1,
            kind: 'submitted',
            data: {
              evidence: [
                { criterionId: 'c1', text: 'nenhum link quebrado' },
                { criterionId: 'c2', text: 'seção ok' },
              ],
            },
          }),
          eventFixture({ seq: 2, kind: 'approved' }),
        ],
      }),
    };
    render(
      <Harness shell={false}>
        <TaskTab api={api} orgId="o1" task={task} onOpenFull={() => {}} />
      </Harness>,
    );
    expect(await screen.findByText('nenhum link quebrado')).toBeTruthy();
    expect(
      screen.getByText(T('taskPanelCriteria', { count: '2/2' })),
    ).toBeTruthy();
    expect(document.querySelectorAll('[data-verdict="passed"]')).toHaveLength(
      2,
    );
  });
});
