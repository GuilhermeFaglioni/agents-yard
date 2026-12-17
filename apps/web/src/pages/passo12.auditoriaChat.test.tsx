import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { ApprovalDTO } from '../chat/types';
import { ApprovalCard } from '../components/ApprovalCard';
import { Harness, T } from '../testShell';
import {
  ChannelEmpty,
  ChannelError,
  ChannelView,
  DmEmpty,
} from './ChannelPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const mount = (over: Partial<ChatApi> = {}) => {
  const { api, realtime } = createFakeChat();
  return render(
    <Harness>
      <ChannelView
        api={{ ...api, ...over } as ChatApi}
        realtime={realtime}
        orgId="o1"
        memberId="m1"
        userName="Ana"
        channelId="c1"
        onOpenTask={() => {}}
      />
    </Harness>,
  );
};

const trigger = {
  id: 't1',
  channelId: 'c1',
  body: 'Oi, resuma o relatório',
  hop: 0,
  createdAt: '2026-01-01T10:00:00.000Z',
  clientId: null,
  author: {
    kind: 'member',
    id: 'm1',
    name: 'Ana',
    handle: 'ana',
    avatar: null,
  },
  runId: null,
};
const failedRun = {
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 't1',
  status: 'failed' as const,
  errorCode: 'timeout' as const,
  reason: 'mention' as const,
};

const approval: ApprovalDTO = {
  id: 'ap1',
  runId: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  tool: 'Bash',
  title: 'Rodar comando',
  detail: 'ls -la',
  status: 'pending',
  createdAt: '2026-01-01T10:00:00.000Z',
  expiresAt: '2026-01-01T11:00:00.000Z',
} as unknown as ApprovalDTO;

const GLYPHS = /[▾▴↻＋🔕⋯✉⚠]/u;

describe('passo 12 · 07: auditoria de design do chat', () => {
  it('A1: o título do canal guarda o nome inteiro no title (para as reticências do celular)', async () => {
    mount({
      messages: async () => ({ messages: [trigger], runs: [] }),
    } as Partial<ChatApi>);
    const h2 = await screen.findByRole('heading', { level: 2 });
    const name = (h2.textContent ?? '').replace('#', '').trim();
    expect(name.length).toBeGreaterThan(0);
    expect(h2.getAttribute('title')).toBe(name);
  });

  it('A2: nomes acessíveis sem glifo ("Ver detalhes", "Nova tarefa", "Tentar de novo")', async () => {
    render(
      <Harness shell={false}>
        <ApprovalCard approval={approval} onDecide={() => {}} />
      </Harness>,
    );
    const more = screen.getByRole('button', { name: T('approvalMore') });
    expect(more.textContent ?? '').not.toMatch(GLYPHS);
    fireEvent.click(more);
    expect(
      screen.getByRole('button', { name: T('approvalLess') }),
    ).toBeTruthy();
    cleanup();

    render(
      <Harness shell={false}>
        <ChannelError onRetry={() => {}} />
      </Harness>,
    );
    expect(screen.getByRole('button', { name: T('retry') })).toBeTruthy();
    cleanup();

    mount({
      messages: async () => ({ messages: [trigger], runs: [] }),
    } as Partial<ChatApi>);
    const btn = await screen.findByRole('button', { name: T('taskNew') });
    expect(btn.textContent ?? '').not.toMatch(GLYPHS);
  });

  it('A3: estados vazio e de erro e a linha silenciosa sem emoji nem glifo; ícone svg oculto', () => {
    const views = [
      <ChannelEmpty key="e" name="geral" onNewTask={() => {}} />,
      <DmEmpty
        key="d"
        who={{ kind: 'agent', id: 'a1', name: 'Yardie' } as never}
      />,
      <ChannelError key="x" onRetry={() => {}} />,
    ];
    for (const v of views) {
      const { container } = render(<Harness shell={false}>{v}</Harness>);
      const big = container.querySelector('.ay-state .big');
      expect(big?.textContent ?? '').not.toMatch(/[#✉⚠]/u);
      expect(big?.querySelector('svg')).toBeTruthy();
      expect(big?.getAttribute('aria-hidden')).toBe('true');
      cleanup();
    }
    const src = readFileSync(
      `${import.meta.dir}/../components/MessageList.tsx`,
      'utf8',
    );
    expect(src).not.toMatch(/🔕|⋯/u);
  });

  it('A4: falhas de "Tentar de novo" e de "Ver o que aconteceu" viram alerta', async () => {
    mount({
      messages: async () => ({ messages: [trigger], runs: [failedRun] }),
      retryRun: async () => {
        throw new Error('boom');
      },
      runLog: async () => {
        throw new Error('boom');
      },
    } as Partial<ChatApi>);
    fireEvent.click(await screen.findByRole('button', { name: T('runRetry') }));
    await waitFor(() =>
      expect(screen.getByText(T('runRetryFailed'))).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole('button', { name: T('runLog') }));
    await waitFor(() =>
      expect(screen.getByText(T('runLogFailed'))).toBeTruthy(),
    );
    const alerts = screen.getAllByRole('alert').map((a) => a.textContent ?? '');
    expect(alerts.some((a) => a.includes(T('runLogFailed')))).toBe(true);
  });

  it('A5: "Ver o que aconteceu" tem aria-expanded e um segundo clique esconde os detalhes', async () => {
    mount({
      messages: async () => ({ messages: [trigger], runs: [failedRun] }),
      runLog: async () => ({
        errorCode: 'timeout',
        errorMessage: 'O modelo demorou demais',
        steps: [],
      }),
    } as Partial<ChatApi>);
    const btn = await screen.findByRole('button', { name: T('runLog') });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(btn);
    await waitFor(() =>
      expect(screen.getByText('O modelo demorou demais')).toBeTruthy(),
    );
    const hide = screen.getByRole('button', { name: T('runLogHide') });
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(hide);
    await waitFor(() =>
      expect(screen.queryByText('O modelo demorou demais')).toBeNull(),
    );
  });

  it('A6: menu da mensagem move o foco, devolve no Escape e fecha ao clicar fora', async () => {
    mount({
      messages: async () => ({ messages: [trigger], runs: [] }),
    } as Partial<ChatApi>);
    const btn = await screen.findByRole('button', {
      name: T('messageActions'),
    });
    fireEvent.click(btn);
    const item = await screen.findByRole('menuitem', {
      name: T('taskFromMessage'),
    });
    await waitFor(() => expect(document.activeElement).toBe(item));
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    expect(screen.getByRole('menuitem')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
  });
});
