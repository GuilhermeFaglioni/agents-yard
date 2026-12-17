import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import i18n from '../i18n';
import { AGENT_TEMPLATES } from '../onboarding/templates';
import { Harness, T } from '../testShell';
import { type AgentsTab, AgentsView } from './AgentsPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('pt-BR');
});

type Props = Parameters<typeof AgentsView>[0];
/** Página com seleção de verdade: `onSelect` abre o agente no painel, como a rota faz. */
function Stateful(props: Omit<Props, 'onSelect' | 'selectedId'>) {
  const [selectedId, setSelectedId] = useState<string | undefined>();
  return (
    <AgentsView {...props} selectedId={selectedId} onSelect={setSelectedId} />
  );
}
const mount = (api: ChatApi, over: Partial<Props> = {}) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <Harness qc={qc}>
      <Stateful
        api={api}
        orgId="o1"
        isOwner
        tab={'agents' as AgentsTab}
        onTab={() => {}}
        onOpenTask={() => {}}
        {...over}
      />
    </Harness>,
  );
};
const spies = (api: ChatApi) => {
  const createAgent = mock(api.createAgent);
  const createRule = mock(api.createRule);
  const createGoal = mock(api.createGoal);
  return {
    api: { ...api, createAgent, createRule, createGoal } as ChatApi,
    createAgent,
    createRule,
    createGoal,
  };
};
const tpl = (id: string) => {
  const found = AGENT_TEMPLATES.find((x) => x.id === id);
  if (!found) throw new Error(id);
  return found;
};
const openPicker = async () => {
  await screen.findAllByTestId('agent-card');
  fireEvent.click(
    screen.getAllByRole('button', { name: T('tplOpen') })[0] as HTMLElement,
  );
  return screen.findByRole('dialog', { name: T('tplModalTitle') });
};

describe('GUI-27: criar agente a partir de um template', () => {
  it('A5: fluxo completo em 3 passos cria o agente com ferramentas, regras e objetivos e abre no painel', async () => {
    const s = spies(createFakeChat().api);
    mount(s.api);
    const dev = tpl('dev').content['pt-BR'];
    let clicks = 0;
    const click = (el: HTMLElement) => {
      clicks++;
      fireEvent.click(el);
    };
    await screen.findAllByTestId('agent-card');
    // passo 1: abrir o seletor
    click(
      screen.getAllByRole('button', { name: T('tplOpen') })[0] as HTMLElement,
    );
    const dlg = await screen.findByRole('dialog', { name: T('tplModalTitle') });
    expect(within(dlg).getByText(T('tplChooseTitle'))).toBeTruthy();
    const list = within(dlg).getByRole('list', { name: T('tplListLabel') });
    expect(within(list).getAllByRole('button')).toHaveLength(4);
    // passo 2: escolher o Dev
    click(
      within(list).getByRole('button', { name: new RegExp(`^${dev.name}`) }),
    );
    expect(
      await within(dlg).findByRole('heading', {
        name: T('tplReviewTitle', { name: dev.name }),
      }),
    ).toBeTruthy();
    expect(
      (
        within(dlg).getByLabelText(
          T('agentInstructions'),
        ) as HTMLTextAreaElement
      ).value,
    ).toBe(dev.instructions);
    // passo 3: criar
    click(within(dlg).getByRole('button', { name: T('tplCreate') }));
    await waitFor(() =>
      expect(s.createGoal).toHaveBeenCalledTimes(dev.goals.length),
    );
    expect(clicks).toBeLessThanOrEqual(3);
    expect(s.createAgent.mock.calls[0]?.[1]).toMatchObject({
      name: dev.name,
      handle: 'dev',
      description: dev.description,
      instructions: dev.instructions,
      tools: [...tpl('dev').tools],
    });
    expect(s.createRule.mock.calls.map((c) => c[2])).toEqual(dev.rules);
    expect(s.createGoal.mock.calls.map((c) => c[2])).toEqual(dev.goals);
    const agentId = s.createRule.mock.calls[0]?.[1];
    expect(s.createGoal.mock.calls[0]?.[1]).toBe(agentId as string);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      await screen.findByText(T('tplCreated', { handle: 'dev' })),
    ).toBeTruthy();
    // o agente abre no painel com as regras e os objetivos do template
    fireEvent.click(
      await screen.findByRole('tab', { name: T('agentPanelRules') }),
    );
    for (const rule of dev.rules)
      expect(await screen.findByText(rule)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: T('agentPanelGoals') }));
    for (const goal of dev.goals)
      expect(await screen.findByText(goal)).toBeTruthy();
  });

  it('A6: edita antes de criar (nome/handle, remove regra, adiciona objetivo); sem campo de senha; Voltar volta à escolha', async () => {
    const s = spies(createFakeChat().api);
    mount(s.api);
    const c = tpl('content').content['pt-BR'];
    let dlg = await openPicker();
    fireEvent.click(
      within(dlg).getByRole('button', { name: new RegExp(`^${c.name}`) }),
    );
    await within(dlg).findByRole('heading', {
      name: T('tplReviewTitle', { name: c.name }),
    });
    fireEvent.click(within(dlg).getByRole('button', { name: T('tplBack') }));
    expect(await within(dlg).findByText(T('tplChooseTitle'))).toBeTruthy();
    fireEvent.click(
      within(dlg).getByRole('button', { name: new RegExp(`^${c.name}`) }),
    );
    dlg = screen.getByRole('dialog', { name: T('tplModalTitle') });
    expect(dlg.querySelector('input[type="password"]')).toBeNull();
    expect(within(dlg).getByText(T('tplNoSecrets'))).toBeTruthy();
    fireEvent.change(within(dlg).getByLabelText(T('agentName')), {
      target: { value: 'Marina Redes' },
    });
    expect(
      (within(dlg).getByLabelText(T('agentHandle')) as HTMLInputElement).value,
    ).toBe('marina_redes');
    fireEvent.click(
      within(dlg).getByRole('button', { name: T('tplRuleRemove', { n: 1 }) }),
    );
    fireEvent.click(within(dlg).getByRole('button', { name: T('tplGoalAdd') }));
    fireEvent.change(
      within(dlg).getByLabelText(T('tplGoalLabel', { n: c.goals.length + 1 })),
      { target: { value: 'Publicar o blog toda quarta.' } },
    );
    // desliga uma ferramenta
    fireEvent.click(within(dlg).getByRole('checkbox', { name: /WebSearch/ }));
    fireEvent.click(within(dlg).getByRole('button', { name: T('tplCreate') }));
    await waitFor(() =>
      expect(s.createGoal).toHaveBeenCalledTimes(c.goals.length + 1),
    );
    expect(s.createAgent.mock.calls[0]?.[1]).toMatchObject({
      name: 'Marina Redes',
      handle: 'marina_redes',
    });
    expect(s.createAgent.mock.calls[0]?.[1].tools).not.toContain('WebSearch');
    expect(s.createRule.mock.calls.map((x) => x[2])).toEqual(c.rules.slice(1));
    expect(s.createGoal.mock.calls.map((x) => x[2])).toEqual([
      ...c.goals,
      'Publicar o blog toda quarta.',
    ]);
  });

  it('A7: com a interface em EN-US, a revisão e o agente criado usam o conteúdo em inglês', async () => {
    await i18n.changeLanguage('en-US');
    const s = spies(createFakeChat().api);
    mount(s.api);
    const en = tpl('support').content['en-US'];
    const dlg = await openPicker();
    fireEvent.click(
      within(dlg).getByRole('button', { name: new RegExp(`^${en.name}`) }),
    );
    expect(
      (
        (await within(dlg).findByLabelText(
          T('tplRuleLabel', { n: 1 }),
        )) as HTMLInputElement
      ).value,
    ).toBe(en.rules[0] as string);
    fireEvent.click(within(dlg).getByRole('button', { name: T('tplCreate') }));
    await waitFor(() =>
      expect(s.createGoal).toHaveBeenCalledTimes(en.goals.length),
    );
    expect(s.createAgent.mock.calls[0]?.[1]).toMatchObject({
      handle: 'support',
      instructions: en.instructions,
    });
    expect(s.createRule.mock.calls.map((x) => x[2])).toEqual(en.rules);
  });

  it('A8: handle em uso fica na revisão; regra que falha avisa itens não salvos; regra longa bloqueia', async () => {
    const base = createFakeChat().api;
    const taken = spies({
      ...base,
      createAgent: async () => {
        throw new ApiError(409, 'handle_taken');
      },
    } as ChatApi);
    const first = mount(taken.api);
    let dlg = await openPicker();
    fireEvent.click(within(dlg).getByRole('button', { name: /^Dev/ }));
    fireEvent.click(
      await within(dlg).findByRole('button', { name: T('tplCreate') }),
    );
    expect(await within(dlg).findByText(T('errHandleTaken'))).toBeTruthy();
    expect(
      screen.getByRole('dialog', { name: T('tplModalTitle') }),
    ).toBeTruthy();
    expect(taken.createRule).not.toHaveBeenCalled();
    expect(taken.createGoal).not.toHaveBeenCalled();
    first.unmount();

    // regra longa: bloqueia antes de chamar o servidor
    const long = spies(createFakeChat().api);
    const second = mount(long.api);
    dlg = await openPicker();
    fireEvent.click(within(dlg).getByRole('button', { name: /^Dev/ }));
    fireEvent.change(
      await within(dlg).findByLabelText(T('tplRuleLabel', { n: 1 })),
      {
        target: { value: 'x'.repeat(501) },
      },
    );
    fireEvent.click(within(dlg).getByRole('button', { name: T('tplCreate') }));
    expect(await within(dlg).findByText(T('tplItemTooLong'))).toBeTruthy();
    expect(long.createAgent).not.toHaveBeenCalled();
    second.unmount();

    // falha parcial: o agente fica criado e o aviso conta o que faltou
    const partialBase = createFakeChat().api;
    let calls = 0;
    const partial = spies({
      ...partialBase,
      createRule: async (o: string, a: string, text: string) => {
        calls++;
        if (calls === 1) throw new ApiError(500);
        return partialBase.createRule(o, a, text);
      },
    } as ChatApi);
    mount(partial.api);
    dlg = await openPicker();
    fireEvent.click(within(dlg).getByRole('button', { name: /^Dev/ }));
    fireEvent.click(
      await within(dlg).findByRole('button', { name: T('tplCreate') }),
    );
    expect(
      await screen.findByText(T('tplPartial', { handle: 'dev', count: 1 })),
    ).toBeTruthy();
    expect(partial.createAgent).toHaveBeenCalledTimes(1);
    expect(partial.createGoal).toHaveBeenCalledTimes(
      tpl('dev').content['pt-BR'].goals.length,
    );
  });

  it('A9: "Começar do zero" abre o assistente; ?new=template abre o seletor só para o dono; vazio oferece os dois', async () => {
    const dlg = await (async () => {
      mount(createFakeChat().api);
      return openPicker();
    })();
    fireEvent.click(
      within(dlg).getByRole('button', { name: new RegExp(T('tplBlank')) }),
    );
    expect(
      await screen.findByRole('dialog', { name: T('agentNewTitle') }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('dialog', { name: T('tplModalTitle') }),
    ).toBeNull();
    cleanup();

    const handled = mock(() => {});
    mount(createFakeChat().api, { newKind: 'template', onNewHandled: handled });
    expect(
      await screen.findByRole('dialog', { name: T('tplModalTitle') }),
    ).toBeTruthy();
    expect(handled).toHaveBeenCalled();
    cleanup();

    const handled2 = mock(() => {});
    mount(createFakeChat().api, {
      isOwner: false,
      newKind: 'template',
      onNewHandled: handled2,
    });
    await screen.findAllByTestId('agent-card');
    expect(handled2).toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      screen.queryAllByRole('button', { name: T('tplOpen') }),
    ).toHaveLength(0);
    cleanup();

    mount({ ...createFakeChat().api, agents: async () => [] } as ChatApi);
    expect(await screen.findByText(T('agentsEmptyTemplateBody'))).toBeTruthy();
    const empty = screen
      .getByText(T('agentsEmptyTitle'))
      .closest('.ay-state') as HTMLElement;
    expect(
      within(empty).getByRole('button', { name: T('tplOpen') }),
    ).toBeTruthy();
    fireEvent.click(within(empty).getByRole('button', { name: T('tplBlank') }));
    expect(
      await screen.findByRole('dialog', { name: T('agentNewTitle') }),
    ).toBeTruthy();
  });
});
