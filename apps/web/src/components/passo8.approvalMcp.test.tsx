import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import type { ApprovalDTO } from '../chat/types';
import { Harness, T } from '../testShell';
import { ApprovalCard } from './ApprovalCard';

const { cleanup, fireEvent, render, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const approval = (over: Partial<ApprovalDTO> = {}): ApprovalDTO => ({
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  title: 'Usar ferramenta MCP: github',
  detail: 'mcp__github__create_issue',
  status: 'pending',
  decidedBy: null,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  createdAt: new Date().toISOString(),
  ...over,
});
const mount = (a: ApprovalDTO, extra: Record<string, unknown> = {}) =>
  render(
    <Harness shell={false}>
      <ApprovalCard approval={a} onDecide={() => {}} {...extra} />
    </Harness>,
  );

describe('cartão de aprovação de ferramenta MCP', () => {
  it('mostra o selo "MCP · servidor" e a ferramenta como servidor › ferramenta', () => {
    mount(approval());
    expect(
      screen.getByText(T('approvalMcpBadge', { server: 'github' })),
    ).toBeTruthy();
    expect(screen.getByText('github › create_issue')).toBeTruthy();
    expect(screen.getByText(T('approve'))).toBeTruthy();
    expect(screen.getByText(T('deny'))).toBeTruthy();
  });

  it('"Ver detalhes" explica o padrão e como marcar como confiável em Configurações → MCPs', () => {
    const onOpen = mock(() => {});
    mount(approval(), { onOpenMcpSettings: onOpen });
    expect(
      screen.queryByText(T('approvalMcpDetails', { server: 'github' })),
    ).toBeNull();
    fireEvent.click(screen.getByText(new RegExp(T('approvalMore'))));
    expect(
      screen.getByText(T('approvalMcpDetails', { server: 'github' })),
    ).toBeTruthy();
    fireEvent.click(screen.getByText(T('approvalMcpSettingsLink')));
    expect(onOpen).toHaveBeenCalled();
  });

  it('aprovações que não são de MCP continuam iguais', () => {
    mount(approval({ title: 'Executar Bash', detail: 'ls -la' }));
    expect(
      screen.queryByText(T('approvalMcpBadge', { server: 'github' })),
    ).toBeNull();
    expect(screen.getByText('ls -la')).toBeTruthy();
  });
});
