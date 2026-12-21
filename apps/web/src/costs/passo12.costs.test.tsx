import '../testDom';
import { afterEach, describe, expect, it } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeCosts } from '../chat/fakeCosts';
import type { AgentDTO } from '../chat/types';
import i18n from '../i18n';
import { passo12costs } from '../i18n/passo12costs';
import { Sidebar } from '../shell/Sidebar';
import { applyTeamEvent } from '../team/teamCache';
import { Harness, T } from '../testShell';
import { CostsView } from './CostsPage';
import { alertList, barPercent, formatTokens, formatUsd } from './model';
import type { CostReportDTO, CostTotalsDTO } from './types';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
afterEach(cleanup);
// O Testing Library normaliza espaços do DOM (o espaço fixo da moeda vira espaço comum), não do texto buscado.
const n = (text: string) => text.replace(/\s+/g, ' ');

const totals = (costUsd: number, over: Partial<CostTotalsDTO> = {}) => ({
  costUsd,
  apiCostUsd: costUsd,
  inputTokens: 1000,
  outputTokens: 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  runs: 2,
  ...over,
});

const budgetRow = (
  agentId: string,
  name: string,
  over: Partial<CostReportDTO['budget']['agents'][number]> = {},
): CostReportDTO['budget']['agents'][number] => ({
  agentId,
  name,
  handle: name.toLowerCase(),
  monthlyBudgetUsd: null,
  alertPercent: 80,
  spentUsd: 0,
  projectedUsd: 0,
  remainingUsd: null,
  usedPercent: null,
  status: 'none',
  mode: 'warn',
  fallbackModel: null,
  runBudgetUsd: null,
  pausedAt: null,
  pausedScope: null,
  ...over,
});

const report = (over: Partial<CostReportDTO> = {}): CostReportDTO => ({
  currency: 'USD',
  timezone: 'America/Sao_Paulo',
  period: 'month',
  from: '2026-03-01',
  to: '2026-03-03',
  scope: 'all',
  totals: totals(12.5, { apiCostUsd: 10 }),
  byAgent: [
    {
      ...totals(10),
      agentId: 'a1',
      name: 'Yardie',
      handle: 'yardie',
      deleted: false,
    },
    {
      ...totals(2.5),
      agentId: 'a2',
      name: 'Bolt',
      handle: 'bolt',
      deleted: false,
    },
  ],
  // O time soma só a Yardie: o total (12,50) aparece uma vez na página.
  byTeam: [{ ...totals(10), teamId: 't1', name: 'Produto' }],
  byDay: [
    { day: '2026-03-01', costUsd: 2.5 },
    { day: '2026-03-02', costUsd: 0 },
    { day: '2026-03-03', costUsd: 10 },
  ],
  budget: {
    month: '2026-03',
    dayOfMonth: 3,
    daysInMonth: 31,
    totals: {
      budgetUsd: 20,
      spentUsd: 10,
      projectedUsd: 103.333333,
      remainingUsd: 10,
    },
    agents: [
      budgetRow('a1', 'Yardie', {
        monthlyBudgetUsd: 20,
        spentUsd: 10,
        projectedUsd: 103.333333,
        remainingUsd: 10,
        usedPercent: 50,
        status: 'projected',
      }),
      budgetRow('a2', 'Bolt'),
    ],
    org: { monthlyBudgetUsd: null, spentUsd: 12.5, status: 'none' },
  },
  alerts: 1,
  ...over,
});

function mount(over: Partial<ChatApi> = {}, opts: { isOwner?: boolean } = {}) {
  return render(
    <Harness>
      <CostsView
        api={over as ChatApi}
        orgId="o1"
        isOwner={opts.isOwner ?? false}
      />
    </Harness>,
  );
}

describe('passo 12 · 14: modelo do painel de custo', () => {
  it('A8: moeda e tokens formatados pelo idioma', () => {
    expect(formatUsd(12.5, 'en-US')).toBe('$12.50');
    expect(formatUsd(12.5, 'pt-BR')).toMatch(/US\$\s?12,50/);
    expect(formatUsd(0.0123, 'en-US')).toBe('$0.0123');
    expect(formatUsd(0, 'en-US')).toBe('$0.00');
    expect(formatTokens(1_234_567, 'en-US')).toBe('1.2M');
    expect(formatTokens(1_234_567, 'pt-BR')).toContain('1,2');
    expect(formatTokens(950, 'pt-BR')).toBe('950');
  });

  it('A8: largura da barra em % do maior valor, limitada a 0–100', () => {
    expect(barPercent(5, 20)).toBe(25);
    expect(barPercent(0, 0)).toBe(0);
    expect(barPercent(30, 20)).toBe(100);
    expect(barPercent(-1, 20)).toBe(0);
  });

  it('A8: lista de alertas na ordem estourou, passou do limiar, vai estourar', () => {
    const r = report({
      budget: {
        ...report().budget,
        agents: [
          budgetRow('p', 'P', { status: 'projected' }),
          budgetRow('o', 'O', { status: 'ok' }),
          budgetRow('w', 'W', { status: 'warning' }),
          budgetRow('x', 'X', { status: 'over' }),
          budgetRow('n', 'N'),
        ],
      },
    });
    expect(alertList(r).map((a) => a.agentId)).toEqual(['x', 'w', 'p']);
  });

  it('R9: textos com as mesmas chaves em PT-BR e EN-US', () => {
    expect(Object.keys(passo12costs['en-US']).sort()).toEqual(
      Object.keys(passo12costs['pt-BR']).sort(),
    );
  });
});

describe('passo 12 · 14: página de custos', () => {
  it('A9: mostra os números do relatório por agente, por time e o gráfico com tabela alternativa', async () => {
    mount({ costs: async () => report() });
    expect(await screen.findByText(n(formatUsd(12.5, 'pt-BR')))).toBeTruthy();
    const agents = screen.getByRole('list', { name: T('costsByAgent') });
    const yardie = within(agents)
      .getByText('Yardie')
      .closest('li') as HTMLElement;
    expect(within(yardie).getByText(n(formatUsd(10, 'pt-BR')))).toBeTruthy();
    expect(
      within(yardie).getByText(T('costsShare', { percent: '80%' })),
    ).toBeTruthy();
    const teams = screen.getByRole('list', { name: T('costsByTeam') });
    expect(within(teams).getByText('Produto')).toBeTruthy();

    const chart = screen.getByRole('figure', { name: T('costsDaily') });
    expect(
      within(chart).getByText(
        n(
          T('costsDailySummary', {
            total: formatUsd(12.5, 'pt-BR'),
            days: 3,
            value: formatUsd(10, 'pt-BR'),
            day: new Date('2026-03-03T12:00:00Z').toLocaleDateString('pt-BR', {
              day: 'numeric',
              month: 'short',
              timeZone: 'UTC',
            }),
          }),
        ),
      ),
    ).toBeTruthy();
    const toggle = within(chart).getByRole('button', {
      name: T('costsShowTable'),
    });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const table = within(chart).getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });

  it('A9: trocar o período refaz a consulta com o período escolhido', async () => {
    const asked: string[] = [];
    mount({
      costs: async (_orgId: string, period: string) => {
        asked.push(period);
        return report({ period: period as CostReportDTO['period'] });
      },
    } as Partial<ChatApi>);
    await screen.findByText(n(formatUsd(12.5, 'pt-BR')));
    fireEvent.click(screen.getByRole('tab', { name: T('costsPeriod7d') }));
    await waitFor(() => expect(asked).toEqual(['month', '7d']));
    expect(
      screen
        .getByRole('tab', { name: T('costsPeriod7d') })
        .getAttribute('aria-selected'),
    ).toBe('true');
  });

  it('A10: "Orçamento" abre o diálogo, salva valor e limiar e recarrega', async () => {
    let calls = 0;
    const saved: unknown[] = [];
    mount({
      costs: async () => {
        calls += 1;
        return report();
      },
      setAgentBudget: async (
        orgId: string,
        agentId: string,
        input: unknown,
      ) => {
        saved.push([orgId, agentId, input]);
        return {
          agentId,
          monthlyBudgetUsd: 30,
          alertPercent: 75,
          mode: 'warn' as const,
          fallbackModel: null,
          runBudgetUsd: null,
        };
      },
    } as Partial<ChatApi>);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('costsEditBudgetAria', { name: 'Yardie' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const budget = within(dialog).getByLabelText(
      T('costsBudgetField'),
    ) as HTMLInputElement;
    expect(budget.value).toBe('20');
    fireEvent.change(budget, { target: { value: '30' } });
    fireEvent.change(within(dialog).getByLabelText(T('costsAlertField')), {
      target: { value: '75' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    await waitFor(() =>
      expect(saved).toEqual([
        [
          'o1',
          'a1',
          {
            monthlyBudgetUsd: 30,
            alertPercent: 75,
            mode: 'warn',
            runBudgetUsd: null,
          },
        ],
      ]),
    );
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('A10: campo vazio remove o orçamento; valor inválido não chama a API', async () => {
    const saved: unknown[] = [];
    mount({
      costs: async () => report(),
      setAgentBudget: async (
        _o: string,
        agentId: string,
        input: { monthlyBudgetUsd: number | null },
      ) => {
        saved.push(input);
        return {
          agentId,
          monthlyBudgetUsd: input.monthlyBudgetUsd,
          alertPercent: 80,
          mode: 'warn' as const,
          fallbackModel: null,
          runBudgetUsd: null,
        };
      },
    } as Partial<ChatApi>);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('costsEditBudgetAria', { name: 'Yardie' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText(T('costsBudgetField'));
    fireEvent.change(field, { target: { value: '0' } });
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    expect(
      await within(dialog).findByText(T('costsBudgetInvalid')),
    ).toBeTruthy();
    expect(saved).toEqual([]);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    await waitFor(() =>
      expect(saved).toEqual([
        {
          monthlyBudgetUsd: null,
          alertPercent: 80,
          mode: 'warn',
          runBudgetUsd: null,
        },
      ]),
    );
  });

  it('A11: agentes em alerta aparecem no aviso com texto e estado com rótulo', async () => {
    mount({
      costs: async () =>
        report({
          budget: {
            ...report().budget,
            agents: [
              budgetRow('a1', 'Yardie', {
                monthlyBudgetUsd: 20,
                spentUsd: 17,
                projectedUsd: 30,
                remainingUsd: 3,
                usedPercent: 85,
                status: 'warning',
              }),
              budgetRow('a2', 'Bolt', {
                monthlyBudgetUsd: 5,
                spentUsd: 6,
                projectedUsd: 60,
                remainingUsd: -1,
                usedPercent: 120,
                status: 'over',
              }),
            ],
          },
          alerts: 2,
        }),
    });
    const banner = await screen.findByRole('region', {
      name: T('costsAlertsTitle', { count: 2 }),
    });
    const items = within(banner).getAllByRole('listitem');
    expect(items[0]?.textContent).toContain(
      T('costsAlertOver', {
        name: 'Bolt',
        spent: formatUsd(6, 'pt-BR'),
        budget: formatUsd(5, 'pt-BR'),
      }),
    );
    expect(items[1]?.textContent).toContain(
      T('costsAlertWarning', {
        name: 'Yardie',
        percent: 80,
        spent: formatUsd(17, 'pt-BR'),
        budget: formatUsd(20, 'pt-BR'),
      }),
    );
    const table = screen.getByRole('table', {
      name: T('costsBudgetTitle', { month: 'março de 2026' }),
    });
    expect(within(table).getByText(T('costsStatusOver'))).toBeTruthy();
    expect(
      within(table).getByText(T('costsStatusWarning', { percent: 80 })),
    ).toBeTruthy();
  });

  it('A11: a lateral mostra o contador de agentes em alerta no item Custos', () => {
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
          costAlerts={2}
          pathname="/costs"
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
    const link = screen.getByRole('link', { name: `${T('costsNav')} (2)` });
    expect(link.getAttribute('href')).toBe('/costs');
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('A12: período sem custo mostra o estado vazio', async () => {
    mount({
      costs: async () =>
        report({
          totals: totals(0, { runs: 0 }),
          byAgent: [],
          byTeam: [],
          alerts: 0,
        }),
    });
    expect(await screen.findByText(T('costsEmptyTitle'))).toBeTruthy();
  });

  it('A12: falha mostra o erro e "Tentar de novo" refaz a consulta', async () => {
    let calls = 0;
    mount({
      costs: async () => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return report();
      },
    });
    expect(await screen.findByText(T('costsLoadFailed'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: T('retry') }));
    expect(await screen.findByText(n(formatUsd(12.5, 'pt-BR')))).toBeTruthy();
  });
});

describe('GUI-37: ícone da tela de Custos no padrão do redesign', () => {
  const emptyReport = () =>
    report({
      totals: totals(0, { runs: 0 }),
      byAgent: [],
      byTeam: [],
      alerts: 0,
    });

  it('A1: o cabeçalho mostra um ícone lucide antes do título, sem ¤', async () => {
    mount({ costs: async () => emptyReport() });
    await screen.findByText(T('costsEmptyTitle'));
    const title = screen.getByRole('heading', { level: 2 });
    expect(title.textContent).toContain(T('costsTitle'));
    expect(title.textContent).not.toContain('¤');
    expect(title.querySelector('svg.lucide')).not.toBeNull();
  });

  it('A2: o estado vazio mostra um ícone lucide, sem ¤', async () => {
    mount({ costs: async () => emptyReport() });
    const heading = await screen.findByText(T('costsEmptyTitle'));
    const state = heading.closest('.ay-state');
    expect(state).not.toBeNull();
    expect(state?.textContent).not.toContain('¤');
    expect(state?.querySelector('.big svg.lucide')).not.toBeNull();
  });

  it('A3: o item Custos da lateral mostra um ícone lucide, sem ¤, e mantém o nome', () => {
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
          pathname="/costs"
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
    const link = screen.getByRole('link', { name: T('costsNav') });
    expect(link.textContent).not.toContain('¤');
    expect(link.querySelector('svg.lucide')).not.toBeNull();
  });
});

describe('GUI-42: estados de orçamento com ícones lucide', () => {
  it('A4: o aviso e o estado de cada agente usam ícones lucide, sem ⚠ ✓ ↗ ✕', async () => {
    mount({
      costs: async () =>
        report({
          budget: {
            ...report().budget,
            agents: [
              budgetRow('a1', 'Yardie', {
                monthlyBudgetUsd: 20,
                spentUsd: 17,
                projectedUsd: 30,
                remainingUsd: 3,
                usedPercent: 85,
                status: 'warning',
              }),
              budgetRow('a2', 'Bolt', {
                monthlyBudgetUsd: 5,
                spentUsd: 6,
                projectedUsd: 60,
                remainingUsd: -1,
                usedPercent: 120,
                status: 'over',
              }),
              budgetRow('a3', 'Nina', {
                monthlyBudgetUsd: 50,
                spentUsd: 1,
                projectedUsd: 2,
                remainingUsd: 49,
                usedPercent: 2,
                status: 'ok',
              }),
            ],
          },
          alerts: 2,
        }),
    });
    const banner = await screen.findByRole('region', {
      name: T('costsAlertsTitle', { count: 2 }),
    });
    const icons = [...document.querySelectorAll('.ay-cost-alerts h3, .ico')];
    expect(icons.length).toBeGreaterThan(3);
    for (const el of icons)
      expect(el.querySelector('svg.lucide')).not.toBeNull();
    for (const glyph of ['⚠', '✓', '↗', '✕'])
      expect(document.body.textContent).not.toContain(glyph);
    expect(banner).toBeTruthy();
  });
});

describe('passo 12 · 20: orçamento que bloqueia na tela de Custos (R9)', () => {
  const blocking = () =>
    report({
      budget: {
        ...report().budget,
        agents: [
          budgetRow('a1', 'Yardie', {
            monthlyBudgetUsd: 20,
            spentUsd: 21,
            projectedUsd: 60,
            remainingUsd: -1,
            usedPercent: 105,
            status: 'over',
            mode: 'pause',
            pausedAt: '2026-03-03T12:00:00.000Z',
            pausedScope: 'agent',
          }),
          budgetRow('a2', 'Bolt', {
            monthlyBudgetUsd: 5,
            spentUsd: 1,
            projectedUsd: 3,
            remainingUsd: 4,
            usedPercent: 20,
            status: 'ok',
            mode: 'switch_model',
            fallbackModel: 'claude-haiku-5-5',
            runBudgetUsd: 0.5,
          }),
          budgetRow('a3', 'Rex'),
        ],
        org: { monthlyBudgetUsd: 100, spentUsd: 22, status: 'ok' },
      },
    });
  const budgetTable = () =>
    screen.getByRole('table', {
      name: T('costsBudgetTitle', { month: 'março de 2026' }),
    });
  const rowOf = (name: string) =>
    within(budgetTable()).getByText(name).closest('tr') as HTMLElement;

  it('A10: cada agente mostra o modo em palavras simples', async () => {
    mount({ costs: async () => blocking() });
    await screen.findByText(T('costsModePause'));
    expect(within(rowOf('Yardie')).getByText(T('costsModePause'))).toBeTruthy();
    expect(within(rowOf('Bolt')).getByText(T('costsModeSwitch'))).toBeTruthy();
    expect(within(rowOf('Bolt')).getByText('claude-haiku-5-5')).toBeTruthy();
    expect(within(rowOf('Rex')).getByText(T('costsModeWarn'))).toBeTruthy();
    expect(T('costsModeWarn')).toBe('Só avisar');
    expect(T('costsModePause')).toBe('Pausar ao estourar');
    expect(T('costsModeSwitch')).toBe('Trocar de modelo');
  });

  it('A10: agente pausado mostra o selo "Pausado" com ícone lucide; "Retomar" chama a API e recarrega', async () => {
    let calls = 0;
    const resumed: string[][] = [];
    mount({
      costs: async () => {
        calls += 1;
        return blocking();
      },
      setAgentBudget: async () => {
        throw new Error('não usado');
      },
      resumeAgentBudget: async (orgId: string, agentId: string) => {
        resumed.push([orgId, agentId]);
      },
    } as Partial<ChatApi>);
    await screen.findByText(T('costsModePause'));
    const yardie = rowOf('Yardie');
    const badge = within(yardie).getByText(T('costsPaused')).closest('.ay-tag');
    expect(badge).not.toBeNull();
    expect(badge?.querySelector('svg.lucide')).not.toBeNull();
    expect(within(rowOf('Bolt')).queryByText(T('costsPaused'))).toBeNull();
    expect(
      within(rowOf('Bolt')).queryByRole('button', {
        name: T('costsResumeAria', { name: 'Bolt' }),
      }),
    ).toBeNull();
    fireEvent.click(
      within(yardie).getByRole('button', {
        name: T('costsResumeAria', { name: 'Yardie' }),
      }),
    );
    await waitFor(() => expect(resumed).toEqual([['o1', 'a1']]));
    await waitFor(() => expect(calls).toBe(2));
    expect(await screen.findByText(T('costsResumed'))).toBeTruthy();
  });

  it('A10: sem permissão de gerenciar (API sem retomada), o selo aparece mas "Retomar" não', async () => {
    mount({ costs: async () => blocking() });
    await screen.findByText(T('costsModePause'));
    expect(within(rowOf('Yardie')).getByText(T('costsPaused'))).toBeTruthy();
    expect(
      screen.queryByRole('button', {
        name: T('costsResumeAria', { name: 'Yardie' }),
      }),
    ).toBeNull();
  });

  it('A10: o formulário ganha modo, modelo de reserva (só em "Trocar de modelo") e limite por execução', async () => {
    const saved: unknown[] = [];
    mount({
      costs: async () => blocking(),
      setAgentBudget: async (
        _o: string,
        agentId: string,
        input: { monthlyBudgetUsd: number | null },
      ) => {
        saved.push(input);
        return {
          agentId,
          monthlyBudgetUsd: input.monthlyBudgetUsd,
          alertPercent: 80,
          mode: 'switch_model' as const,
          fallbackModel: 'claude-haiku-5-5',
          runBudgetUsd: 1.5,
        };
      },
    } as Partial<ChatApi>);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('costsEditBudgetAria', { name: 'Rex' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    const mode = within(dialog).getByLabelText(
      T('costsModeField'),
    ) as HTMLSelectElement;
    expect(mode.value).toBe('warn');
    expect(within(dialog).queryByLabelText(T('costsFallbackField'))).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(T('costsBudgetField')), {
      target: { value: '10' },
    });
    fireEvent.change(mode, { target: { value: 'switch_model' } });
    const fallback = within(dialog).getByLabelText(
      T('costsFallbackField'),
    ) as HTMLInputElement;
    expect(fallback.required).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(T('costsRunBudgetField')), {
      target: { value: '1,5' },
    });
    // modelo de reserva vazio: não chama a API
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    expect(
      await within(dialog).findByText(T('costsFallbackRequired')),
    ).toBeTruthy();
    expect(saved).toEqual([]);
    fireEvent.change(fallback, { target: { value: ' claude-haiku-5-5 ' } });
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    await waitFor(() =>
      expect(saved).toEqual([
        {
          monthlyBudgetUsd: 10,
          alertPercent: 80,
          mode: 'switch_model',
          fallbackModel: 'claude-haiku-5-5',
          runBudgetUsd: 1.5,
        },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('A10: o formulário abre com o modo, o modelo e o limite gravados', async () => {
    mount({
      costs: async () => blocking(),
      setAgentBudget: async () => {
        throw new Error('não usado');
      },
    } as Partial<ChatApi>);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('costsEditBudgetAria', { name: 'Bolt' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      (within(dialog).getByLabelText(T('costsModeField')) as HTMLSelectElement)
        .value,
    ).toBe('switch_model');
    expect(
      (
        within(dialog).getByLabelText(
          T('costsFallbackField'),
        ) as HTMLInputElement
      ).value,
    ).toBe('claude-haiku-5-5');
    expect(
      (
        within(dialog).getByLabelText(
          T('costsRunBudgetField'),
        ) as HTMLInputElement
      ).value,
    ).toBe('0.5');
  });

  it('A10: o 400 do servidor aparece no formulário, que continua aberto', async () => {
    mount({
      costs: async () => blocking(),
      setAgentBudget: async () => {
        throw new ApiError(400, 'invalid_budget', 'Invalid budget');
      },
    } as Partial<ChatApi>);
    fireEvent.click(
      await screen.findByRole('button', {
        name: T('costsEditBudgetAria', { name: 'Yardie' }),
      }),
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toBe(T('costsBudgetRejected'));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('A10: o topo mostra o orçamento da org (gasto, orçamento e situação); só o owner edita', async () => {
    const saved: unknown[] = [];
    let calls = 0;
    mount(
      {
        costs: async () => {
          calls += 1;
          return blocking();
        },
        setOrgBudget: async (
          orgId: string,
          monthlyBudgetUsd: number | null,
        ) => {
          saved.push([orgId, monthlyBudgetUsd]);
          return { monthlyBudgetUsd };
        },
      } as Partial<ChatApi>,
      { isOwner: true },
    );
    const org = await screen.findByRole('region', {
      name: T('costsOrgBudgetTitle', { month: 'março de 2026' }),
    });
    expect(
      within(org).getByText(
        n(
          T('costsMeterLabel', {
            spent: formatUsd(22, 'pt-BR'),
            budget: formatUsd(100, 'pt-BR'),
            percent: '22%',
          }),
        ),
      ),
    ).toBeTruthy();
    expect(within(org).getByText(T('costsStatusOk'))).toBeTruthy();
    fireEvent.click(
      within(org).getByRole('button', { name: T('costsOrgBudgetEdit') }),
    );
    const dialog = await screen.findByRole('dialog');
    const field = within(dialog).getByLabelText(
      T('costsBudgetField'),
    ) as HTMLInputElement;
    expect(field.value).toBe('100');
    fireEvent.change(field, { target: { value: '250' } });
    fireEvent.click(
      within(dialog).getByRole('button', { name: T('costsBudgetSave') }),
    );
    await waitFor(() => expect(saved).toEqual([['o1', 250]]));
    await waitFor(() => expect(calls).toBe(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('A10: quem não é owner vê o orçamento da org sem botão de editar', async () => {
    mount({
      costs: async () => blocking(),
      setOrgBudget: async () => ({ monthlyBudgetUsd: 1 }),
    } as Partial<ChatApi>);
    const org = await screen.findByRole('region', {
      name: T('costsOrgBudgetTitle', { month: 'março de 2026' }),
    });
    expect(within(org).queryByRole('button')).toBeNull();
  });

  it('A10: org sem orçamento diz isso em palavras', async () => {
    mount({ costs: async () => report() }, { isOwner: true });
    const org = await screen.findByRole('region', {
      name: T('costsOrgBudgetTitle', { month: 'março de 2026' }),
    });
    expect(within(org).getByText(T('costsOrgBudgetNone'))).toBeTruthy();
  });

  it('A10: agent.budget_paused e agent.updated recarregam o relatório de custos', () => {
    const qc = new QueryClient();
    qc.setQueryData(['costs', 'o1', 'month'], report());
    applyTeamEvent(qc, 'o1', {
      type: 'agent.budget_paused',
      agentId: 'a1',
      scope: 'agent',
    });
    expect(qc.getQueryState(['costs', 'o1', 'month'])?.isInvalidated).toBe(
      true,
    );
    qc.setQueryData(['costs', 'o1', 'month'], report());
    applyTeamEvent(qc, 'o1', {
      type: 'agent.updated',
      agent: {
        id: 'a1',
        handle: 'yardie',
        name: 'Yardie',
      } as AgentDTO,
    });
    expect(qc.getQueryState(['costs', 'o1', 'month'])?.isInvalidated).toBe(
      true,
    );
  });

  it('A10: o fake de demonstração tem um agente pausado e "Retomar" tira a pausa', async () => {
    const { api } = createFakeCosts();
    const before = await api.costs('o1', 'month');
    const paused = before.budget.agents.filter((a) => a.pausedAt);
    expect(paused.length).toBe(1);
    expect(before.budget.org.monthlyBudgetUsd).not.toBeNull();
    expect(new Set(before.budget.agents.map((a) => a.mode))).toEqual(
      new Set(['warn', 'pause', 'switch_model']),
    );
    await api.resumeAgentBudget('o1', paused[0]?.agentId ?? '');
    const after = await api.costs('o1', 'month');
    expect(after.budget.agents.every((a) => a.pausedAt === null)).toBe(true);
    await expect(
      api.setAgentBudget('o1', 'a1', {
        monthlyBudgetUsd: 10,
        mode: 'switch_model',
      }),
    ).rejects.toMatchObject({ status: 400, code: 'invalid_budget' });
    await api.setOrgBudget('o1', 300);
    expect((await api.costs('o1', 'month')).budget.org.monthlyBudgetUsd).toBe(
      300,
    );
  });
});
