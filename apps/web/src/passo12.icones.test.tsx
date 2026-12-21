import './testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { I18nextProvider } from 'react-i18next';
import { TaskBoard } from './components/TaskBoard';
import i18n from './i18n';
import { Sidebar } from './shell/Sidebar';
import { Harness, T } from './testShell';

// Spec docs/specs/passo-12/20-icones-em-texto.md (GUI-42). A3 está em pages/passo8.connectorsReview.test.tsx e
// A4 em costs/passo12.costs.test.tsx, junto dos testes que já montam essas telas.

const { cleanup, render, within } = await import('@testing-library/react');
const screen = within(document.body);
afterEach(cleanup);

describe('GUI-42: ícones lucide no lugar de glifos de texto', () => {
  it('A1: o item Meu dia da lateral mostra um ícone lucide, sem ☀, e mantém o nome', () => {
    const noop = () => {};
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          userId="u1"
          userName="Ana"
          orgName="Yard"
          channels={[]}
          dms={[]}
          agents={[]}
          teams={[]}
          presence={{}}
          pendingTasks={0}
          costAlerts={0}
          pathname="/my-day"
          search=""
          isOwner
          rail={false}
          isMobile={false}
          theme="dark"
          onToggleRail={noop}
          onToggleTheme={noop}
          onNavigate={noop}
          onOpenPalette={noop}
          onNewChannel={noop}
          onNewDm={noop}
          onOpenAgentDm={noop}
          onNewAgent={noop}
          onNewTeam={noop}
        />
      </I18nextProvider>,
    );
    const link = screen.getByRole('link', { name: T('myDayNav') });
    expect(link.textContent).not.toContain('☀');
    expect(link.querySelector('svg.lucide')).not.toBeNull();
  });

  it('A2: o estado vazio de Tarefas mostra um ícone lucide no lugar do ✓', () => {
    render(
      <Harness shell={false}>
        <TaskBoard
          tasks={[]}
          view="status"
          emptyHint
          selectedId={null}
          onSelect={() => {}}
          isVerifying={() => false}
        />
      </Harness>,
    );
    const state = screen.getByText(T('tasksEmptyTitle')).closest('.ay-state');
    expect(state?.textContent).not.toContain('✓');
    expect(state?.querySelector('.big svg.lucide')).not.toBeNull();
  });

  it('A3: o CSS da busca não desenha mais o ⌕', () => {
    const css = readFileSync(`${import.meta.dir}/settings.css`, 'utf8');
    expect(css).not.toContain('⌕');
  });
});
