import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { ChannelView } from './ChannelPage';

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
  author: { kind: 'member', id: 'm1', name: 'Ana', handle: 'ana', avatar: null },
  runId: null,
};
const run = (status: 'failed' | 'done') => ({
  id: 'r1',
  agentId: 'a1',
  channelId: 'c1',
  triggerMessageId: 't1',
  status,
  errorCode: status === 'failed' ? ('timeout' as const) : null,
  reason: 'mention' as const,
});

describe('passo 12 · 04: falha de run no canal', () => {
  it('A6: run falha mostra "Tentar de novo" e clicar reexecuta a run pelo id', async () => {
    const calls: string[] = [];
    mount({
      messages: async () => ({ messages: [trigger], runs: [run('failed')] }),
      retryRun: async (orgId: string, runId: string) => {
        calls.push(`${orgId}:${runId}`);
        return { run: { id: runId, status: 'queued' } };
      },
    } as Partial<ChatApi>);
    fireEvent.click(await screen.findByRole('button', { name: T('runRetry') }));
    await waitFor(() => expect(calls).toEqual(['o1:r1']));
  });

  it('A7: "Ver log" busca o log da run e mostra a mensagem de erro', async () => {
    const asked: string[] = [];
    mount({
      messages: async () => ({ messages: [trigger], runs: [run('failed')] }),
      runLog: async (orgId: string, runId: string) => {
        asked.push(`${orgId}:${runId}`);
        return {
          errorCode: 'timeout',
          errorMessage: 'slow',
          steps: [{ seq: 1, code: 'timeout', message: 'slow', retryable: true }],
        };
      },
    } as Partial<ChatApi>);
    fireEvent.click(await screen.findByRole('button', { name: T('runLog') }));
    expect(await screen.findByText('slow')).toBeTruthy();
    expect(asked).toEqual(['o1:r1']);
  });

  it('A8: run concluída não mostra "Tentar de novo" nem "Ver log"', async () => {
    mount({
      messages: async () => ({ messages: [trigger], runs: [run('done')] }),
    } as Partial<ChatApi>);
    await screen.findByText('Oi, resuma o relatório');
    expect(screen.queryByRole('button', { name: T('runRetry') })).toBeNull();
    expect(screen.queryByRole('button', { name: T('runLog') })).toBeNull();
  });
});
