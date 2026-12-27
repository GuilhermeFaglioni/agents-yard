import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { AgentConfigForm } from '../components/AgentConfigForm';
import { NewAgentModal } from '../components/NewAgentModal';
import { models as texts } from '../i18n/models';
import { normalizeSettingsSearch, SettingsView } from '../pages/SettingsPage';
import { agentFixture } from '../team/fixtures';
import { Harness, T } from '../testShell';
import type { ModelProvider, ModelsApi, ModelsData, TestResult } from './api';

// Passo 15 · 02 · spec docs/specs/passo-15/02-provedores-de-ia.md

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const provider = (over: Partial<ModelProvider> = {}): ModelProvider => ({
  id: 'p1',
  name: 'DeepSeek',
  kind: 'anthropic_compatible',
  baseUrl: 'https://api.deepseek.com/anthropic',
  model: 'deepseek-flash',
  hasKey: true,
  serves: { agents: true, decisions: true },
  agentCount: 2,
  ...over,
});
const claude = provider({
  id: 'p2',
  name: 'Conta da empresa',
  kind: 'claude_subscription',
  baseUrl: null,
  model: null,
  serves: { agents: true, decisions: false },
  agentCount: 0,
});
const jev = provider({
  id: 'p3',
  name: 'Jev',
  kind: 'jev',
  baseUrl: null,
  model: null,
  serves: { agents: false, decisions: true },
  agentCount: 0,
});
const data = (over: Partial<ModelsData> = {}): ModelsData => ({
  providers: [provider(), claude, jev],
  settings: {
    agentProviderId: null,
    decision: {
      mode: 'env',
      providerId: null,
      model: null,
      minConfidence: 0.6,
      timeoutMs: 8000,
    },
  },
  decisionFromEnv: null,
  ...over,
});

const fakeApi = (initial = data()) => ({
  load: mock(async (_o: string) => initial),
  create: mock(async (..._a: Parameters<ModelsApi['create']>) => provider()),
  update: mock(async (..._a: Parameters<ModelsApi['update']>) => provider()),
  remove: mock(async (_o: string, _id: string) => {}),
  test: mock(
    async (..._a: Parameters<ModelsApi['test']>): Promise<TestResult> => ({
      ok: true,
      latencyMs: 321,
    }),
  ),
  saveSettings: mock(
    async (..._a: Parameters<ModelsApi['saveSettings']>) => initial.settings,
  ),
  startLogin: mock(async (..._a: Parameters<ModelsApi['startLogin']>) => ({
    machineId: 'mc1',
    machineName: 'Notebook',
    online: true,
    codex: true,
    status: 'disconnected' as const,
    email: null,
    plan: null,
    message: null,
  })),
  cancelLogin: mock(async (..._a: Parameters<ModelsApi['cancelLogin']>) => {}),
  logout: mock(async (..._a: Parameters<ModelsApi['logout']>) => {}),
});

const tab = (api: ModelsApi, isOwner = true) =>
  render(
    <Harness>
      <SettingsView
        api={createFakeChat().api}
        orgId="o1"
        orgName="Agents Yard"
        user={{ name: 'Ana', email: 'ana@x.com' }}
        theme="dark"
        onTheme={() => {}}
        tab="models"
        isOwner={isOwner}
        models={api}
      />
    </Harness>,
  );
const field = (name: string | RegExp) =>
  screen.getByLabelText(name) as HTMLInputElement;
const type = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }));
const openRow = async (index: number) => {
  const rows = await screen.findAllByTestId('provider-row');
  const row = rows[index] as HTMLElement;
  fireEvent.click(row.closest('button') ?? row.querySelector('button') ?? row);
};
const openNew = async () => {
  fireEvent.click(await screen.findByRole('button', { name: T('modelsNew') }));
};

describe('Configurações → Modelos de IA', () => {
  it('A12: ?tab=models lista os provedores, para que servem e quantos agentes usam', async () => {
    expect(normalizeSettingsSearch({ tab: 'models' })).toEqual({
      tab: 'models',
    });
    tab(fakeApi());
    const rows = await screen.findAllByTestId('provider-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('DeepSeek');
    expect(rows[0]?.textContent).toContain('2 agentes');
    expect(rows[0]?.textContent).toContain(T('modelsUseDecisions'));
    expect(rows[1]?.textContent).not.toContain(T('modelsUseDecisions'));
    expect(rows[1]?.textContent).toContain('nenhum agente');
  });

  it('A12: vazio explica o login do computador e oferece o primeiro cadastro', async () => {
    tab(fakeApi(data({ providers: [] })));
    expect(await screen.findByText(T('modelsEmptyBody'))).toBeTruthy();
    expect(
      screen.getAllByRole('button', { name: T('modelsNew') }),
    ).toHaveLength(1);
  });

  it('A12: erro ao carregar mostra a barra com tentar de novo', async () => {
    const api = fakeApi();
    api.load.mockImplementation(async () => {
      throw new ApiError(500);
    });
    tab(api);
    expect(await screen.findByText(T('modelsLoadFailed'))).toBeTruthy();
    expect(screen.queryByText(T('modelsEmptyTitle'))).toBeNull();
    const before = api.load.mock.calls.length;
    click(T('retry'));
    await waitFor(() =>
      expect(api.load.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it('A12: falha ao atualizar a lista não apaga o que está sendo editado', async () => {
    const api = fakeApi();
    api.saveSettings.mockImplementation(async () => {
      api.load.mockImplementation(async () => {
        throw new ApiError(500);
      });
      return data().settings;
    });
    tab(api);
    await openRow(0);
    type(T('modelsName'), 'Em edição');
    type(T('modelsAgents'), 'p1');
    expect(await screen.findByText(T('modelsLoadFailed'))).toBeTruthy();
    expect(field(T('modelsName')).value).toBe('Em edição');
  });

  it('A12: membro lê sem criar, editar, testar nem excluir', async () => {
    tab(fakeApi(), false);
    await openRow(0);
    expect(screen.getByText(T('modelsOwnerOnly'))).toBeTruthy();
    expect(field(T('modelsAgents')).disabled).toBe(true);
    expect(
      (field(T('modelsName')).closest('fieldset') as HTMLFieldSetElement)
        .disabled,
    ).toBe(true);
    for (const name of [
      T('modelsNew'),
      T('modelsTest'),
      T('agentSave'),
      `Excluir DeepSeek`,
    ])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('A12: o atalho DeepSeek preenche endereço e modelo; criar envia o tipo compatível', async () => {
    const api = fakeApi();
    tab(api);
    await openNew();
    type(new RegExp(`^${T('modelsKind')}`), 'deepseek');
    expect(field(new RegExp(`^${T('modelsUrl')}`)).value).toBe(
      'https://api.deepseek.com/anthropic',
    );
    type(/^Chave/, ' sk-123 ');
    expect(field(/^Chave/).type).toBe('password');
    click(T('modelsCreate'));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]).toEqual([
      'o1',
      {
        name: 'DeepSeek',
        kind: 'anthropic_compatible',
        key: 'sk-123',
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-flash[1m]',
      },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('A12: nome repetido aparece no modal e o que foi digitado fica', async () => {
    const api = fakeApi();
    api.create.mockImplementation(async () => {
      throw new ApiError(409, 'name_taken');
    });
    tab(api);
    await openNew();
    type(/^Chave/, 'sk-1');
    click(T('modelsCreate'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      T('modelsErr_name_taken'),
    );
    expect(field(/^Chave/).value).toBe('sk-1');
  });

  it('A12: testar mostra o resultado e o motivo da falha; some quando a chave muda', async () => {
    const api = fakeApi();
    tab(api);
    await openNew();
    type(/^Chave/, 'sk-1');
    click(T('modelsTest'));
    expect(await screen.findByText('Respondeu em 321 ms.')).toBeTruthy();
    api.test.mockImplementation(async () => ({
      ok: false,
      reason: 'http',
      status: 401,
      detail: 'chave "x" inválida',
    }));
    type(/^Chave/, 'sk-2');
    expect(screen.queryByText('Respondeu em 321 ms.')).toBeNull();
    click(T('modelsTest'));
    expect(
      await screen.findByText('O provedor recusou (401). chave "x" inválida'),
    ).toBeTruthy();
    expect(api.test.mock.calls[1]?.[1]).toEqual({
      kind: 'anthropic',
      key: 'sk-2',
      model: null,
    });
  });

  it('A12: a chave salva só aparece como definida; salvar sem trocar não a envia', async () => {
    const api = fakeApi();
    tab(api);
    await openRow(0);
    expect(screen.getByText(T('secretSet'))).toBeTruthy();
    type(T('modelsName'), 'DeepSeek 2');
    click(T('agentSave'));
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]).toEqual([
      'o1',
      'p1',
      {
        name: 'DeepSeek 2',
        baseUrl: 'https://api.deepseek.com/anthropic',
        model: 'deepseek-flash',
      },
    ]);
  });

  it('A12: trocar o endereço pede a chave de novo antes de salvar', async () => {
    tab(fakeApi());
    await openRow(0);
    type(new RegExp(`^${T('modelsUrl')}`), 'https://outro.exemplo/anthropic');
    expect(screen.getByText(T('modelsUrlKey'))).toBeTruthy();
    const save = () =>
      screen.getByRole('button', { name: T('agentSave') }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    type(/^Chave/, 'nova');
    expect(save().disabled).toBe(false);
  });

  it('A12: excluir avisa quantos agentes voltam ao padrão', async () => {
    const api = fakeApi();
    tab(api);
    await openRow(0);
    click('Excluir DeepSeek');
    expect(screen.getByText(/2 agentes usam este provedor/)).toBeTruthy();
    click(T('modelsDeleteConfirm'));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('o1', 'p1'));
  });

  it('A12: o padrão dos agentes salva ao escolher e só lista quem serve para agentes', async () => {
    const api = fakeApi();
    tab(api);
    await screen.findAllByTestId('provider-row');
    const select = field(T('modelsAgents')) as unknown as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      T('modelsMachine'),
      'DeepSeek',
      'Conta da empresa',
    ]);
    type(T('modelsAgents'), 'p1');
    await waitFor(() =>
      expect(api.saveSettings).toHaveBeenCalledWith('o1', {
        agentProviderId: 'p1',
      }),
    );
  });

  it('A12: decisões: escolhe o provedor, testa a decisão, valida os limites e salva', async () => {
    const api = fakeApi();
    api.test.mockImplementation(async () => ({
      ok: true,
      latencyMs: 90,
      answer: 'B',
      confidence: 0.913,
    }));
    tab(api);
    fireEvent.click(
      await screen.findByRole('button', {
        name: `${T('modelsConfigure')} ${T('modelsDecision')}`,
      }),
    );
    const who = field(T('modelsWho')) as unknown as HTMLSelectElement;
    expect([...who.options].map((o) => o.value)).toEqual([
      'env',
      'rules',
      'p1',
      'p3',
    ]);
    type(T('modelsWho'), 'p3');
    click(T('modelsTest'));
    expect(
      await screen.findByText(/escolheu "B" com confiança 0.91/),
    ).toBeTruthy();
    expect(api.test.mock.calls[0]?.[1]).toEqual({ id: 'p3', decision: true });
    const save = () =>
      screen.getByRole('button', { name: T('agentSave') }) as HTMLButtonElement;
    type(/^Confiança/, '2');
    expect(save().disabled).toBe(true);
    type(/^Confiança/, '0,8');
    fireEvent.click(save());
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledTimes(1));
    expect(api.saveSettings.mock.calls[0]?.[1]).toEqual({
      decision: {
        mode: 'provider',
        providerId: 'p3',
        model: null,
        minConfidence: 0.8,
        timeoutMs: 8000,
      },
    });
  });

  it('A12: as mesmas chaves de texto em PT-BR e EN-US', () => {
    expect(Object.keys(texts['en-US'])).toEqual(Object.keys(texts['pt-BR']));
  });
});

describe('Provedor do agente', () => {
  const config = (
    models: ModelsData | undefined,
    agent: Partial<ReturnType<typeof agentFixture>> = {},
  ) => {
    const onSubmit = mock(async (_input: unknown) => {});
    render(
      <Harness>
        <AgentConfigForm
          agent={agentFixture(agent)}
          models={models}
          onSubmit={onSubmit}
          onEditAvatar={() => {}}
          onRequestDelete={() => {}}
        />
      </Harness>,
    );
    return onSubmit;
  };
  const model = () => field(new RegExp(`^${T('agentModel')}`));

  it('A13: sem provedores carregados o formulário fica como era e não envia a escolha', async () => {
    const onSubmit = config(undefined);
    expect(screen.queryByLabelText(T('agentProvider'))).toBeNull();
    expect(model().tagName).toBe('SELECT');
    click(T('agentSave'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).not.toHaveProperty('modelProviderMode');
  });

  it('A13: provedor compatível troca o modelo por texto livre e envia a escolha', async () => {
    const onSubmit = config(data(), { model: 'claude-sonnet-5-5' });
    expect(model().tagName).toBe('SELECT');
    type(T('agentProvider'), 'p1');
    expect(model().tagName).toBe('INPUT');
    expect(model().value).toBe('');
    expect(model().placeholder).toBe('deepseek-flash');
    type(new RegExp(`^${T('agentModel')}`), 'deepseek-pro');
    click(T('agentSave'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      modelProviderMode: 'provider',
      modelProviderId: 'p1',
      model: 'deepseek-pro',
    });
  });

  it('A13: herdando um padrão compatível, o modelo vem do provedor e fica travado', () => {
    const base = data();
    config({ ...base, settings: { ...base.settings, agentProviderId: 'p1' } });
    expect(model().disabled).toBe(true);
    expect(model().value).toBe('deepseek-flash');
    expect(screen.getByText(T('agentProviderModelHint'))).toBeTruthy();
  });

  it('A13: a escolha salva reaparece e Descartar volta para ela; Jev não é opção', () => {
    config(data(), {
      modelProviderMode: 'provider',
      modelProviderId: 'p2',
      model: 'claude-futuro-9',
    });
    const select = field(T('agentProvider')) as unknown as HTMLSelectElement;
    expect(select.value).toBe('p2');
    expect([...select.options].map((o) => o.value)).toEqual([
      'default',
      'machine',
      'p1',
      'p2',
    ]);
    expect(model().value).toBe('claude-futuro-9');
    type(T('agentProvider'), 'machine');
    click(T('agentDiscard'));
    expect(select.value).toBe('p2');
    expect(model().value).toBe('claude-futuro-9');
  });

  it('A13: sem mexer no provedor, salvar outra coisa não reenvia a escolha', async () => {
    const onSubmit = config(data({ providers: [claude] }), {
      modelProviderMode: 'provider',
      modelProviderId: 'p1',
      model: 'deepseek-pro',
    });
    expect(screen.getByText(T('agentProviderGone'))).toBeTruthy();
    click(T('agentSave'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const sent = onSubmit.mock.calls[0]?.[0];
    expect(sent).not.toHaveProperty('modelProviderId');
    expect(sent).not.toHaveProperty('model');
  });

  it('A13: depois de salvar, a escolha não vai de novo no próximo salvar', async () => {
    const onSubmit = mock(async (_input: unknown) => {});
    const form = (agent: Partial<ReturnType<typeof agentFixture>>) => (
      <Harness>
        <AgentConfigForm
          agent={agentFixture(agent)}
          models={data()}
          onSubmit={onSubmit}
          onEditAvatar={() => {}}
          onRequestDelete={() => {}}
        />
      </Harness>
    );
    const { rerender } = render(form({ model: null }));
    type(T('agentProvider'), 'p1');
    click(T('agentSave'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toHaveProperty('modelProviderId', 'p1');
    rerender(
      form({
        model: null,
        modelProviderMode: 'provider',
        modelProviderId: 'p1',
      }),
    );
    // outra aba exclui o provedor
    rerender(form({ model: null }));
    click(T('agentSave'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1]?.[0]).not.toHaveProperty('modelProviderId');
  });

  it('A13: criar agente também escolhe o provedor', async () => {
    const onSubmit = mock(async (_draft: unknown) => {});
    render(
      <Harness>
        <NewAgentModal
          teams={[]}
          models={data()}
          onSubmit={onSubmit}
          onClose={() => {}}
        />
      </Harness>,
    );
    type(new RegExp(`^${T('agentName')}`), 'Lia');
    click(T('agentNext'));
    click(T('agentNext'));
    type(T('agentProvider'), 'machine');
    click(T('agentCreate'));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      input: { modelProviderMode: 'machine', modelProviderId: null },
    });
  });
});
