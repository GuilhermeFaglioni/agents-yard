import '../testDom';
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const mount = (api: ChatApi, isOwner = true) =>
  render(
    <Harness>
      <AgentsView
        api={api}
        orgId="o1"
        isOwner={isOwner}
        memberId="m1"
        tab={'agents' as AgentsTab}
        onTab={() => {}}
        onSelect={() => {}}
        onOpenTask={() => {}}
        selectedId="a3"
      />
    </Harness>,
  );

describe('painel do agente · passo 9', () => {
  it('aba Regras ao lado de Memória, com as regras do agente', async () => {
    mount(createFakeChat().api);
    await screen.findAllByTestId('agent-card');
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs.some((x) => x?.startsWith(T('agentPanelRules')))).toBe(true);
    fireEvent.click(
      screen
        .getAllByRole('tab')
        .find((x) =>
          x.textContent?.startsWith(T('agentPanelRules')),
        ) as HTMLElement,
    );
    expect(
      await screen.findByText('Responda sempre em português.'),
    ).toBeTruthy();
  });

  it('o Perfil traz o acompanhamento padrão', async () => {
    mount(createFakeChat().api);
    await screen.findAllByTestId('agent-card');
    expect(
      await screen.findByRole('radiogroup', { name: T('followUpAgentLabel') }),
    ).toBeTruthy();
  });
});
