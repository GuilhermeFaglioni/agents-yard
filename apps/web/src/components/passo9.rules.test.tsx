import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import type { Realtime, RealtimeHandlers } from '../chat/realtime';
import type { AgentDTO, RuleDTO } from '../chat/types';
import { agentRulesKey, applyRuleEvent } from '../rules/cache';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import { AgentRulesTab } from './AgentRulesTab';

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const members = async () => [
  { id: 'm1', name: 'Ana' },
  { id: 'm2', name: 'Bia' },
];
const setup = async (
  over: Partial<ChatApi> = {},
  props: { isOwner?: boolean; memberId?: string } = {},
  base: ChatApi = createFakeChat().api,
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) => {
  const api = { ...base, orgMembers: members, ...over } as ChatApi;
  const agent = (await api.agents('o1')).find((a) => a.id === 'a3') as AgentDTO;
  render(
    <Harness shell={false} qc={qc}>
      <AgentRulesTab
        api={api}
        orgId="o1"
        agent={agent}
        isOwner={props.isOwner ?? true}
        memberId={props.memberId ?? 'm1'}
      />
    </Harness>,
  );
  return { api, qc };
};
/** `código` entre crases vira <code> (sem as crases); compara pelo conteúdo do parágrafo. */
const ruleP = (text: string) => (_: string, el: Element | null) =>
  el?.tagName === 'P' &&
  el.className === 'ay-rule-text' &&
  el.textContent === text.replaceAll('`', '');
const field = () =>
  screen.getByLabelText(T('ruleNewLabel')) as HTMLTextAreaElement;
const editName = (n: string) => n.startsWith(T('ruleEditAria', { text: '' }));
const delName = (n: string) => n.startsWith(T('ruleDeleteAria', { text: '' }));
const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });

describe('A17 · aba Regras do agente', () => {
  it('lista texto, autor, origem e data, com o contador x/50', async () => {
    await setup();
    expect(
      await screen.findByText(ruleP('Nunca rode `rm -rf` sem eu pedir.')),
    ).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByText('Bia')).toBeTruthy();
    expect(screen.getByText(T('ruleSource_approval_denial'))).toBeTruthy();
    expect(screen.getByText(T('ruleSource_human_message'))).toBeTruthy();
    expect(screen.getByText(T('rulesCount', { n: 2, max: 50 }))).toBeTruthy();
    expect(screen.getAllByRole('time')).toHaveLength(2);
  });

  it('qualquer membro adiciona (texto aparado) e o contador de caracteres anda', async () => {
    const base = createFakeChat().api;
    const createRule = mock(base.createRule);
    await setup(
      { createRule } as Partial<ChatApi>,
      { isOwner: false, memberId: 'm3' },
      base,
    );
    await screen.findByText('Responda sempre em português.');
    expect(screen.getByText(T('ruleCounter', { n: 0 }))).toBeTruthy();
    type(field(), '  Nunca faça deploy às sextas.  ');
    expect(screen.getByText(T('ruleCounter', { n: 28 }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('ruleAdd') }));
    await waitFor(() => expect(createRule).toHaveBeenCalled());
    expect(createRule.mock.calls[0]?.slice(1)).toEqual([
      'a3',
      'Nunca faça deploy às sextas.',
    ]);
    expect(
      await screen.findByText('Nunca faça deploy às sextas.'),
    ).toBeTruthy();
    expect(field().value).toBe('');
  });

  it('texto vazio ou acima de 500 caracteres desabilita "Adicionar"', async () => {
    await setup();
    await screen.findByText('Responda sempre em português.');
    const add = screen.getByRole('button', {
      name: T('ruleAdd'),
    }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    type(field(), 'x'.repeat(501));
    expect(add.disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain(
      T('ruleOver', { n: 1 }),
    );
    type(field(), 'x'.repeat(500));
    expect(add.disabled).toBe(false);
  });

  it('50/50: avisa o limite e desabilita adicionar', async () => {
    const many: RuleDTO[] = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`,
      agentId: 'a3',
      text: `Regra ${i}`,
      authorMemberId: 'm1',
      source: 'human_message',
      sourceId: null,
      createdAt: '2026-11-20T12:00:00.000Z',
      updatedAt: '2026-11-20T12:00:00.000Z',
    }));
    await setup({ agentRules: async () => many } as Partial<ChatApi>);
    expect(await screen.findByText(T('rulesFull'))).toBeTruthy();
    expect(field().disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: T('ruleAdd') }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('só o dono ou o autor vê editar/apagar', async () => {
    await setup({}, { isOwner: false, memberId: 'm2' });
    await screen.findByText('Responda sempre em português.');
    // Bia (m2) é autora de r2 e não de r1
    expect(screen.getAllByRole('button', { name: editName })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: delName })).toHaveLength(1);
  });

  it('o dono edita e apaga qualquer regra', async () => {
    const base = createFakeChat().api;
    const updateRule = mock(base.updateRule);
    const deleteRule = mock(base.deleteRule);
    await setup({ updateRule, deleteRule } as Partial<ChatApi>, {}, base);
    await screen.findByText('Responda sempre em português.');
    expect(screen.getAllByRole('button', { name: editName })).toHaveLength(2);
    fireEvent.click(
      screen.getAllByRole('button', { name: editName })[1] as HTMLElement,
    );
    const ta = screen.getByLabelText(T('ruleEditLabel')) as HTMLTextAreaElement;
    expect(ta.value).toBe('Responda sempre em português.');
    type(ta, 'Responda em pt-BR.');
    fireEvent.click(screen.getByRole('button', { name: T('ruleSave') }));
    await waitFor(() => expect(updateRule).toHaveBeenCalled());
    expect(updateRule.mock.calls[0]?.slice(1)).toEqual([
      'a3',
      'r2',
      'Responda em pt-BR.',
    ]);
    expect(await screen.findByText('Responda em pt-BR.')).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole('button', {
        name: delName,
      })[0] as HTMLElement,
    );
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: T('ruleDeleteConfirm'),
      }),
    );
    await waitFor(() => expect(deleteRule).toHaveBeenCalled());
    expect(deleteRule.mock.calls[0]?.slice(1)).toEqual(['a3', 'r1']);
    await waitFor(() =>
      expect(
        screen.queryByText(ruleP('Nunca rode `rm -rf` sem eu pedir.')),
      ).toBeNull(),
    );
  });

  it('403 do servidor vira aviso, não quebra a lista', async () => {
    const base = createFakeChat().api;
    const { ApiError } = await import('../chat/api');
    await setup({
      deleteRule: async () => {
        throw new ApiError(403, 'forbidden');
      },
      updateRule: base.updateRule,
    } as Partial<ChatApi>);
    await screen.findByText('Responda sempre em português.');
    fireEvent.click(
      screen.getAllByRole('button', {
        name: delName,
      })[0] as HTMLElement,
    );
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: T('ruleDeleteConfirm'),
      }),
    );
    expect(await screen.findByText(T('ruleForbidden'))).toBeTruthy();
    expect(screen.getByText('Responda sempre em português.')).toBeTruthy();
  });

  it('estado vazio e erro de carregamento', async () => {
    await setup({ agentRules: async () => [] } as Partial<ChatApi>);
    expect(await screen.findByText(T('rulesEmptyTitle'))).toBeTruthy();
    cleanup();
    await setup({
      agentRules: async () => {
        throw new Error('x');
      },
    } as Partial<ChatApi>);
    expect(await screen.findByText(T('rulesLoadFailed'))).toBeTruthy();
  });
});

describe('passo 9 fix-web · regras: origem, acessibilidade e nova tentativa', () => {
  it('regra salva a partir da conversa (resposta a pergunta ou mensagem) tem origem "Conversa"', async () => {
    await setup();
    await screen.findByText('Responda sempre em português.');
    expect(screen.getByText('Conversa')).toBeTruthy();
    expect(screen.queryByText('Manual')).toBeNull();
  });

  it('editar e apagar levam o texto da regra no nome acessível', async () => {
    await setup();
    await screen.findByText('Responda sempre em português.');
    expect(
      screen.getByRole('button', {
        name: T('ruleEditAria', { text: 'Responda sempre em português.' }),
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', {
        name: T('ruleDeleteAria', {
          text: 'Nunca rode `rm -rf` sem eu pedir.',
        }),
      }),
    ).toBeTruthy();
  });

  it('o contador e o erro descrevem o campo; só o erro é aria-live', async () => {
    await setup();
    await screen.findByText('Responda sempre em português.');
    type(field(), 'x'.repeat(501));
    const ids = (field().getAttribute('aria-describedby') ?? '').split(' ');
    const described = ids.map((id) => document.getElementById(id));
    expect(described.every((el) => !!el)).toBe(true);
    const counter = described.find((el) =>
      el?.textContent?.includes(T('ruleCounter', { n: 501 })),
    );
    expect(counter).toBeTruthy();
    expect(counter?.getAttribute('aria-live')).toBeNull();
    const error = described.find((el) =>
      el?.textContent?.includes(T('ruleOver', { n: 1 })),
    );
    expect(error).toBeTruthy();
    expect(
      error?.getAttribute('aria-live') === 'polite' ||
        error?.getAttribute('role') === 'alert',
    ).toBe(true);
    type(field(), 'ok');
    expect(
      (field().getAttribute('aria-describedby') ?? '').split(' '),
    ).toHaveLength(1);
  });

  it('erro ao carregar oferece "Tentar de novo" e recarrega', async () => {
    const base = createFakeChat().api;
    let calls = 0;
    await setup(
      {
        agentRules: async (o: string, a: string) => {
          calls += 1;
          if (calls === 1) throw new Error('x');
          return base.agentRules(o, a);
        },
      } as Partial<ChatApi>,
      {},
      base,
    );
    expect(await screen.findByText(T('rulesLoadFailed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('retry') }));
    expect(
      await screen.findByText('Responda sempre em português.'),
    ).toBeTruthy();
  });
});

describe('agent.rule.updated em tempo real', () => {
  it('revalida só as regras do agente', async () => {
    const qc = new QueryClient();
    qc.setQueryData(agentRulesKey('o1', 'a3'), []);
    qc.setQueryData(agentRulesKey('o1', 'a4'), []);
    applyRuleEvent(qc, 'o1', {
      type: 'agent.rule.updated',
      agentId: 'a3',
      ruleId: 'r1',
    });
    expect(qc.getQueryState(agentRulesKey('o1', 'a3'))?.isInvalidated).toBe(
      true,
    );
    expect(qc.getQueryState(agentRulesKey('o1', 'a4'))?.isInvalidated).toBe(
      false,
    );
  });

  it('o evento chegando pelo realtime atualiza a lista aberta', async () => {
    let handlers: RealtimeHandlers | undefined;
    const realtime: Realtime = {
      connect: (_o, h) => {
        handlers = h;
        return () => {};
      },
    };
    const fake = createFakeChat();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const api = { ...fake.api, orgMembers: members } as ChatApi;
    const agent = (await api.agents('o1')).find(
      (a) => a.id === 'a3',
    ) as AgentDTO;
    // biome-ignore lint/correctness/noComponentHookFactories: componente de teste com o hook de realtime
    const Live = () => {
      useTeamRealtime(realtime, 'o1');
      return (
        <AgentRulesTab
          api={api}
          orgId="o1"
          agent={agent}
          isOwner
          memberId="m1"
        />
      );
    };
    render(
      <Harness shell={false} qc={qc}>
        <Live />
      </Harness>,
    );
    await screen.findByText('Responda sempre em português.');
    await api.createRule('o1', 'a3', 'Regra vinda de outra aba.');
    expect(screen.queryByText('Regra vinda de outra aba.')).toBeNull();
    act(() =>
      handlers?.onEvent({
        type: 'agent.rule.updated',
        agentId: 'a3',
        ruleId: 'rx',
      }),
    );
    expect(await screen.findByText('Regra vinda de outra aba.')).toBeTruthy();
  });
});
