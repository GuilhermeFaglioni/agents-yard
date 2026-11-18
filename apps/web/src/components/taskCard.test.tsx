import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { taskFixture } from '../tasks/fixtures';
import { Harness } from '../testShell';
import { TaskCard } from './TaskCard';

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

const mount = (task: ReturnType<typeof taskFixture>) =>
  render(
    <Harness shell={false}>
      <TaskCard task={task} />
    </Harness>,
  );

describe('TaskCard: responsável', () => {
  it('time mostra o nome (nunca @undefined)', () => {
    mount(
      taskFixture({ assignee: { kind: 'team', id: 'tm1', name: 'Time Web' } }),
    );
    const meta = screen.getByTestId('task-card').textContent ?? '';
    expect(meta).toContain('Time Web');
    expect(meta).not.toContain('undefined');
  });
  it('pessoa mostra o nome', () => {
    mount(
      taskFixture({ assignee: { kind: 'member', id: 'm9', name: 'Beatriz' } }),
    );
    const meta = screen.getByTestId('task-card').textContent ?? '';
    expect(meta).toContain('Beatriz');
    expect(meta).not.toContain('undefined');
  });
  it('agente mostra @handle', () => {
    mount(taskFixture());
    expect(screen.getByTestId('task-card').textContent).toMatch(/@\w+/);
  });
});
