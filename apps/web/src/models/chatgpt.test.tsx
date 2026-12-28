import '../testDom';
import { afterEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { runErrorText } from '../chat/runState';
import type { ServerEvent } from '../chat/types';
import { AgentConfigForm } from '../components/AgentConfigForm';
import { models as texts } from '../i18n/models';
import { SettingsView } from '../pages/SettingsPage';
import { agentFixture } from '../team/fixtures';
import { useTeamRealtime } from '../team/useTeamRealtime';
import { Harness, T } from '../testShell';
import {
  LOGIN_POLL_MS,
  type ModelProvider,
  type ModelProviderLogin,
  type ModelsApi,
  type ModelsData,
  modelsKey,
  modelsRefetchInterval,
} from './api';

// Passo 15 · 04 · spec docs/specs/passo-15/04-assinatura-chatgpt.md (A12, R7)

const { act, cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);

const login = (over: Partial<ModelProviderLogin> = {}): ModelProviderLogin => ({
  machineId: 'mc1',
  machineName: 'Notebook de casa',
  online: true,
  codex: true,
  status: 'disconnected',
  email: null,
  plan: null,
  message: null,
  ...over,
});
const gpt = (logins: ModelProviderLogin[]): ModelProvider => ({
  id: 'g1',
  name: 'ChatGPT da empresa',
  kind: 'chatgpt_subscription',
  baseUrl: null,
  model: null,
  hasKey: false,
  serves: { agents: true, decisions: false },
  agentCount: 0,
  logins,
});
const data = (
  providers: ModelProvider[],
  agentProviderId: string | null = null,
): ModelsData => ({
  providers,
  settings: {
    agentProviderId,
    decision: {
      mode: 'env',
      providerId: null,
      model: null,
      minConfidence: 0.6,
      timeoutMs: 8000,
    },
  },
  decisionFromEnv: null,
});

const fakeApi = (initial: ModelsData, created?: ModelProvider) => ({
  load: mock(async (_o: string) => initial),
  create: mock(
    async (..._a: Parameters<ModelsApi['create']>) =>
      created ?? (initial.providers[0] as ModelProvider),
  ),
  update: mock(
    async (..._a: Parameters<ModelsApi['update']>) =>
      initial.providers[0] as ModelProvider,
  ),
  remove: mock(async (_o: string, _id: string) => {}),
  test: mock(async (..._a: Parameters<ModelsApi['test']>) => ({
    ok: true as const,
    latencyMs: 1,
  })),
  saveSettings: mock(
    async (..._a: Parameters<ModelsApi['saveSettings']>) => initial.settings,
  ),
  startLogin: mock(async (..._a: Parameters<ModelsApi['startLogin']>) =>
    login(),
  ),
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
const openRow = async (index = 0) => {
  const rows = await screen.findAllByTestId('provider-row');
  const row = rows[index] as HTMLElement;
  fireEvent.click(row.closest('button') ?? row.querySelector('button') ?? row);
};
const loginRows = async () => {
  await screen.findByText(T('gptLoginsTitle'));
  return screen.queryAllByTestId('gpt-login');
};
const rowOf = async (index: number) =>
  within((await loginRows())[index] as HTMLElement);
const click = (scope: ReturnType<typeof within>, name: string) =>
  fireEvent.click(scope.getByRole('button', { name }));

const SIX = [
  login({ machineId: 'mc1', machineName: 'Notebook de casa' }),
  login({
    machineId: 'mc2',
    machineName: 'Notebook do trabalho',
    status: 'pending',
    code: {
      url: 'https://auth.openai.com/codex/device',
      userCode: 'ABCD-EFGH',
      expiresAt: '2026-12-27T12:00:00Z',
    },
  }),
  login({
    machineId: 'mc3',
    machineName: 'Mac do escritório',
    status: 'connected',
    plan: 'Plus',
    email: 'a***@exemplo.com',
  }),
  login({
    machineId: 'mc4',
    machineName: 'Mini PC',
    status: 'failed',
    message: 'code_expired',
  }),
  login({ machineId: 'mc5', machineName: 'Torre', online: false }),
  login({ machineId: 'mc6', machineName: 'Servidor', codex: false }),
];

describe('Assinatura do ChatGPT · cadastro', () => {
  it('A12: a opção não pede chave, endereço nem teste, e depois de criar abre o painel', async () => {
    const provider = gpt([login()]);
    const api = fakeApi(data([provider]), provider);
    tab(api);
    fireEvent.click(
      await screen.findByRole('button', { name: T('modelsNew') }),
    );
    // lista com 1 provedor: o botão de novo fica no cabeçalho
    const select = screen.getByLabelText(
      new RegExp(`^${T('modelsKind')}`),
    ) as HTMLSelectElement;
    expect(
      [...select.options].some(
        (o) =>
          o.value === 'chatgpt_subscription' &&
          o.textContent === T('modelsKind_chatgpt_subscription'),
      ),
    ).toBe(true);
    fireEvent.change(select, { target: { value: 'chatgpt_subscription' } });
    expect(screen.queryByLabelText(/^Chave/)).toBeNull();
    expect(
      screen.queryByLabelText(new RegExp(`^${T('modelsUrl')}`)),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: T('modelsTest') })).toBeNull();
    expect(
      screen.getByLabelText(new RegExp(`^${T('modelsModel')}`)),
    ).toBeTruthy();
    expect(screen.getByText(T('modelsServesAgents'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('modelsCreate') }));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]).toEqual([
      'o1',
      { name: 'ChatGPT', kind: 'chatgpt_subscription', model: null },
    ]);
    expect(await screen.findByText(T('gptLoginsTitle'))).toBeTruthy();
  });
});

describe('Assinatura do ChatGPT · conta por computador', () => {
  it('A12: lista uma linha por computador com o estado de cada um', async () => {
    tab(fakeApi(data([gpt(SIX)])));
    await openRow();
    const rows = await loginRows();
    expect(rows).toHaveLength(6);
    const tags = [
      'gptState_disconnected',
      'gptState_pending',
      'gptState_connected',
      'gptState_failed',
      'gptState_offline',
      'gptState_missing',
    ];
    rows.forEach((row, i) => {
      expect(within(row).getByText(T(tags[i] as string))).toBeTruthy();
    });
    expect(rows[2]?.textContent).toContain('Plus');
    expect(rows[2]?.textContent).toContain('a***@exemplo.com');
    expect(rows[4]?.textContent).toContain(T('gptOfflineText'));
    expect(rows[5]?.textContent).toContain(T('gptMissingText'));
    // fora do ar e sem Codex não têm botão
    expect(within(rows[4] as HTMLElement).queryAllByRole('button').length).toBe(
      0,
    );
    expect(within(rows[5] as HTMLElement).queryAllByRole('button').length).toBe(
      0,
    );
    expect(screen.getByText(T('gptHint'))).toBeTruthy();
  });

  it('A12: nenhum computador cadastrado tem aviso próprio', async () => {
    tab(fakeApi(data([gpt([])])));
    await openRow();
    expect(await screen.findByText(T('gptNoMachines'))).toBeTruthy();
    expect((await loginRows()).length).toBe(0);
  });

  it('A12: conectar inicia o login no computador e a tela busca de novo', async () => {
    const api = fakeApi(data([gpt([login()])]));
    tab(api);
    await openRow();
    const before = api.load.mock.calls.length;
    click(await rowOf(0), T('gptConnect'));
    await waitFor(() => expect(api.startLogin).toHaveBeenCalledTimes(1));
    expect(api.startLogin.mock.calls[0]).toEqual(['o1', 'g1', 'mc1']);
    await waitFor(() =>
      expect(api.load.mock.calls.length).toBeGreaterThan(before),
    );
  });

  it('A12: aguardando mostra o código, copia e abre o link seguro em nova aba', async () => {
    const writeText = mock(async (_t: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const api = fakeApi(data([gpt([SIX[1] as ModelProviderLogin])]));
    tab(api);
    await openRow();
    const row = await rowOf(0);
    expect(row.getByText('ABCD-EFGH')).toBeTruthy();
    const link = row.getByRole('link', {
      name: new RegExp(T('gptOpenPage').replace('↗', '').trim()),
    }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(
      'https://auth.openai.com/codex/device',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    click(row, T('gptCopy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('ABCD-EFGH'));
    click(row, T('gptCancel'));
    await waitFor(() => expect(api.cancelLogin).toHaveBeenCalledTimes(1));
    expect(api.cancelLogin.mock.calls[0]).toEqual(['o1', 'g1', 'mc2']);
  });

  it('A12: endereço que não é https nunca vira link', async () => {
    const bad = login({
      status: 'pending',
      code: {
        url: 'javascript:alert(1)',
        userCode: 'ZZZZ-1111',
        expiresAt: '2026-12-27T12:00:00Z',
      },
    });
    tab(fakeApi(data([gpt([bad])])));
    await openRow();
    const row = await rowOf(0);
    expect(row.getByText('ZZZZ-1111')).toBeTruthy();
    expect(row.queryAllByRole('link').length).toBe(0);
    expect(document.querySelectorAll('a[href^="javascript"]').length).toBe(0);
  });

  it('A12: desconectar pede confirmação antes de chamar o servidor', async () => {
    const api = fakeApi(data([gpt([SIX[2] as ModelProviderLogin])]));
    tab(api);
    await openRow();
    click(await rowOf(0), T('gptDisconnect'));
    expect(api.logout).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('gptDisconnectConfirm') }),
    );
    await waitFor(() => expect(api.logout).toHaveBeenCalledTimes(1));
    expect(api.logout.mock.calls[0]).toEqual(['o1', 'g1', 'mc3']);
  });

  it('A12: falhou traduz o código da mensagem; código desconhecido tem texto genérico', async () => {
    const codes = [
      'codex_missing',
      'code_expired',
      'start_failed',
      'credential_failed',
      'account_unavailable',
      'timeout',
    ];
    tab(
      fakeApi(
        data([
          gpt([
            ...codes.map((message, i) =>
              login({
                machineId: `m${i}`,
                machineName: `PC ${i}`,
                status: 'failed',
                message,
              }),
            ),
            login({
              machineId: 'mx',
              machineName: 'PC x',
              status: 'failed',
              message: 'algo_novo',
            }),
          ]),
        ]),
      ),
    );
    await openRow();
    const rows = await loginRows();
    codes.forEach((code, i) => {
      expect(rows[i]?.textContent).toContain(T(`gptReason_${code}`));
    });
    expect(rows[6]?.textContent).toContain(T('gptReason_unknown'));
    expect(rows[6]?.textContent).not.toContain('algo_novo');
    // falhou pode tentar de novo
    expect(
      within(rows[0] as HTMLElement).getByRole('button', {
        name: T('gptConnect'),
      }),
    ).toBeTruthy();
  });

  it('A12: 409 machine_offline e codex_missing têm mensagem própria', async () => {
    const api = fakeApi(data([gpt([login()])]));
    api.startLogin.mockImplementation(async () => {
      throw new ApiError(409, 'machine_offline');
    });
    tab(api);
    await openRow();
    click(await rowOf(0), T('gptConnect'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      T('gptErr_machine_offline'),
    );
    api.startLogin.mockImplementation(async () => {
      throw new ApiError(409, 'codex_missing');
    });
    click(await rowOf(0), T('gptConnect'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        T('gptErr_codex_missing'),
      ),
    );
  });

  it('A12: membro vê o estado sem botões e sem o código', async () => {
    tab(fakeApi(data([gpt(SIX)])), false);
    await openRow();
    const rows = await loginRows();
    expect(rows).toHaveLength(6);
    expect(rows[1]?.textContent).toContain(T('gptState_pending'));
    expect(screen.queryAllByText('ABCD-EFGH').length).toBe(0);
    for (const row of rows) {
      expect(within(row).queryAllByRole('button').length).toBe(0);
      expect(within(row).queryAllByRole('link').length).toBe(0);
    }
  });

  it('A12: a lista mostra uma etiqueta curta do estado', async () => {
    const connected = gpt([SIX[2] as ModelProviderLogin]);
    const idle = { ...gpt([login()]), id: 'g2', name: 'Outro ChatGPT' };
    tab(fakeApi(data([connected, idle])));
    const rows = await screen.findAllByTestId('provider-row');
    expect(
      within(rows[0] as HTMLElement).getByText(T('gptState_connected')),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).getByText(T('gptState_disconnected')),
    ).toBeTruthy();
    expect(
      within(rows[0] as HTMLElement).queryAllByText(T('gptState_disconnected'))
        .length,
    ).toBe(0);
  });
});

function Live({
  realtime,
}: {
  realtime: ReturnType<typeof createFakeChat>['realtime'];
}) {
  useTeamRealtime(realtime, 'o1');
  return null;
}

describe('Assinatura do ChatGPT · tempo real', () => {
  it('A12: models.updated invalida a lista de provedores da organização', () => {
    const { realtime, emit } = createFakeChat();
    const qc = new QueryClient();
    qc.setQueryData(modelsKey('o1'), data([]));
    qc.setQueryData(modelsKey('o2'), data([]));
    render(
      <Harness qc={qc} shell={false}>
        <Live realtime={realtime} />
      </Harness>,
    );
    const stale = (k: readonly unknown[]) =>
      qc.getQueryState(k)?.isInvalidated === true;
    expect(stale(modelsKey('o1'))).toBe(false);
    act(() =>
      emit({ type: 'models.updated', orgId: 'o1' } as unknown as ServerEvent),
    );
    expect(stale(modelsKey('o1'))).toBe(true);
    expect(stale(modelsKey('o2'))).toBe(false);
  });

  it('A12: com login aguardando, busca de novo a cada 5 s; sem espera, não', () => {
    expect(LOGIN_POLL_MS).toBe(5000);
    expect(modelsRefetchInterval(data([gpt(SIX)]))).toBe(5000);
    expect(modelsRefetchInterval(data([gpt([login()])]))).toBe(false);
    expect(modelsRefetchInterval(undefined)).toBe(false);
  });
});

describe('Assinatura do ChatGPT · agente', () => {
  const config = (
    models: ModelsData,
    agent: Partial<ReturnType<typeof agentFixture>> = {},
  ) =>
    render(
      <Harness>
        <AgentConfigForm
          agent={agentFixture({ machineId: 'mc1', ...agent })}
          models={models}
          onSubmit={async () => {}}
          onEditAvatar={() => {}}
          onRequestDelete={() => {}}
        />
      </Harness>,
    );
  const provider = () =>
    screen.getByLabelText(T('agentProvider')) as HTMLSelectElement;

  it('A12: o provedor é escolhível, sem sugerir modelo do Claude, e avisa dos CLIs', () => {
    config(data([gpt([login({ status: 'connected' })])]), {
      model: 'claude-sonnet-5-5',
    });
    expect([...provider().options].map((o) => o.value)).toContain('g1');
    fireEvent.change(provider(), { target: { value: 'g1' } });
    const model = screen.getByLabelText(
      new RegExp(`^${T('agentModel')}`),
    ) as HTMLInputElement;
    expect(model.tagName).toBe('INPUT');
    expect(model.value).toBe('');
    expect(document.querySelectorAll('option[value^="claude-"]').length).toBe(
      0,
    );
    expect(screen.getByText(T('agentGptCli'))).toBeTruthy();
    expect(screen.queryAllByText(T('agentGptNotConnected')).length).toBe(0);
  });

  it('A12: avisa quando o computador do agente não está conectado', () => {
    config(data([gpt([login({ status: 'disconnected' })])]), {
      modelProviderMode: 'provider',
      modelProviderId: 'g1',
    });
    expect(screen.getByText(T('agentGptNotConnected'))).toBeTruthy();
  });

  it('A12: seguindo a organização, o aviso vale para o padrão', () => {
    config(data([gpt([login({ status: 'failed' })])], 'g1'));
    expect(screen.getByText(T('agentGptNotConnected'))).toBeTruthy();
  });

  it('A12: as mesmas chaves de texto em PT-BR e EN-US', () => {
    expect(Object.keys(texts['en-US'])).toEqual(Object.keys(texts['pt-BR']));
    expect(texts['pt-BR']).toHaveProperty('gptLoginsTitle');
  });

  it('A10: a recusa e a exclusão falam também do login, não só da chave', () => {
    expect(runErrorText('provider_rejected', 'pt-BR')).toContain('login');
    expect(runErrorText('provider_rejected', 'en-US')).toContain('sign-in');
    expect(texts['pt-BR'].modelsDangerBody).toContain('login');
    expect(texts['en-US'].modelsDangerBody).toContain('sign-in');
  });
});
