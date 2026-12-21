import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { Realtime, RealtimeHandlers } from '../chat/realtime';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { ConversationCard } from './ConversationCard';
import { bannerConversations, conversationView, endedReasonKey } from './model';
import type { ConversationDTO } from './types';
import { useConversations } from './useConversations';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const conv = (over: Partial<ConversationDTO> = {}): ConversationDTO => ({
  id: 'c1',
  channelId: 'ch1',
  topic: 'Plano de lançamento',
  objective: 'Fechar o cronograma',
  status: 'active',
  round: 2,
  maxRounds: 10,
  endedReason: null,
  participants: [
    { agentId: 'a1', handle: 'ana', name: 'Ana' },
    { agentId: 'a2', handle: 'beto', name: 'Beto' },
  ],
  nextAgentId: 'a2',
  startedByAgentId: 'a1',
  openingMessageId: 'm1',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  ...over,
});

describe('passo 12 · 25: modelo', () => {
  it('mapeia cada endedReason para um texto', () => {
    const reasons = [
      'max_rounds',
      'agreed',
      'objective_met',
      'no_reply',
      'no_participants',
      'stopped_by_member',
      'turn_failed',
      'turn_canceled',
    ];
    const labels = reasons.map((r) => T(endedReasonKey(r) as string));
    expect(new Set(labels).size).toBe(reasons.length);
    expect(T(endedReasonKey('max_rounds') as string)).toBe(
      'Limite de rodadas atingido',
    );
    expect(endedReasonKey('desconhecido')).toBeNull();
    expect(endedReasonKey(null)).toBeNull();
  });

  it('view-model: ativa mostra a vez; encerrada mostra o motivo', () => {
    expect(conversationView(conv()).next?.handle).toBe('beto');
    const done = conversationView(
      conv({ status: 'done', endedReason: 'agreed', nextAgentId: null }),
    );
    expect(done).toMatchObject({ active: false, tone: 'ok', next: null });
    expect(done.reasonKey).toBe('convReasonAgreed');
    expect(conversationView(conv({ status: 'stopped' })).tone).toBe('warn');
    expect(conversationView(conv({ round: 11 })).round).toBe(10);
  });

  it('banner: só ativas sem mensagem de abertura carregada', () => {
    const list = [
      conv({ id: 'a' }),
      conv({ id: 'b', openingMessageId: null }),
      conv({ id: 'c', status: 'done', openingMessageId: null }),
    ];
    expect(bannerConversations(list, new Set(['m1'])).map((c) => c.id)).toEqual(
      ['b'],
    );
  });
});

const mount = (c: ConversationDTO, onStop = mock(async () => {})) => {
  render(
    <Harness shell={false}>
      <ConversationCard conversation={c} agents={[]} onStop={onStop} />
    </Harness>,
  );
  return onStop;
};

describe('passo 12 · 25: cartão', () => {
  it('ativa: tema, objetivo, participantes, rodada, vez e botão', () => {
    mount(conv());
    const card = screen.getByRole('region', { name: /Plano de lançamento/ });
    expect(within(card).getByText('Em andamento')).toBeTruthy();
    expect(within(card).getByText(/Fechar o cronograma/)).toBeTruthy();
    expect(within(card).getByText('@ana')).toBeTruthy();
    expect(within(card).getByText(/Rodada 2 de 10/)).toBeTruthy();
    expect(within(card).getByText(/Vez de @beto/)).toBeTruthy();
    expect(
      within(card).getByRole('button', { name: /Encerrar a conversa/ }),
    ).toBeTruthy();
  });

  it.each([
    ['done', 'agreed', 'Concluída', 'Os agentes encerraram'],
    ['done', 'max_rounds', 'Concluída', 'Limite de rodadas atingido'],
    ['done', 'objective_met', 'Concluída', 'Objetivo cumprido'],
    ['stopped', 'no_reply', 'Interrompida', 'Um agente não respondeu'],
    [
      'stopped',
      'stopped_by_member',
      'Interrompida',
      'Interrompida por um membro',
    ],
    ['stopped', 'turn_failed', 'Interrompida', 'Falha em um turno'],
    ['stopped', 'turn_canceled', 'Interrompida', 'Turno cancelado'],
    ['stopped', 'no_participants', 'Interrompida', 'Sem participantes'],
  ] as const)(
    '%s/%s mostra chip e motivo, sem botão',
    (status, reason, chip, label) => {
      mount(conv({ status, endedReason: reason, nextAgentId: null }));
      expect(screen.getByText(chip)).toBeTruthy();
      expect(screen.getByText(new RegExp(label))).toBeTruthy();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.queryByText(/Vez de/)).toBeNull();
    },
  );

  it('encerrar chama onStop e fica desabilitado enquanto pendente', async () => {
    let finish: () => void = () => {};
    const onStop = mock(
      () =>
        new Promise<void>((r) => {
          finish = r;
        }),
    );
    mount(conv(), onStop);
    const btn = screen.getByRole('button', { name: /Encerrar a conversa/ });
    fireEvent.click(btn);
    expect(onStop).toHaveBeenCalledWith('c1');
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(true));
    await act(async () => finish());
    await waitFor(() =>
      expect((btn as HTMLButtonElement).disabled).toBe(false),
    );
  });
});

describe('passo 12 · 25: dados e tempo real', () => {
  const setup = () => {
    let handlers: RealtimeHandlers | undefined;
    const realtime: Realtime = {
      connect: (_o, h) => {
        handlers = h;
        return () => {};
      },
    };
    const conversations = mock(async () => [conv()]);
    const stopConversation = mock(async () => conv({ status: 'stopped' }));
    const api = {
      ...(createFakeChat().api as ChatApi),
      conversations,
      stopConversation,
    } as ChatApi;
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // biome-ignore lint/correctness/noComponentHookFactories: componente de teste
    const Live = () => {
      useTeamRealtime(realtime, 'o1');
      const { conversations: list, stop } = useConversations(api, 'o1', 'ch1');
      return (
        <div>
          <span>{list.length} conversas</span>
          <button type="button" onClick={() => stop('c1')}>
            parar
          </button>
        </div>
      );
    };
    render(
      <Harness shell={false} qc={qc}>
        <Live />
      </Harness>,
    );
    return {
      emit: (e: never) => handlers?.onEvent(e),
      conversations,
      stopConversation,
    };
  };

  it('conversation.updated refaz a busca do canal', async () => {
    const s = setup();
    await screen.findByText('1 conversas');
    expect(s.conversations).toHaveBeenCalledTimes(1);
    await act(async () =>
      s.emit({
        type: 'conversation.updated',
        conversation: { id: 'c1', channelId: 'ch1' },
      } as never),
    );
    await waitFor(() => expect(s.conversations).toHaveBeenCalledTimes(2));
  });

  it('parar chama o endpoint e erro vira toast', async () => {
    const s = setup();
    await screen.findByText('1 conversas');
    s.stopConversation.mockImplementationOnce(async () => {
      throw new Error('HTTP 409');
    });
    fireEvent.click(screen.getByText('parar'));
    await screen.findByText(T('convStopFailed'));
    expect(s.stopConversation).toHaveBeenCalledWith('o1', 'c1');
  });
});
