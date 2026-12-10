import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { routineKey } from '../routines/cache';
import { Harness, T } from '../testShell';
import { RoutineDetailView, RoutinesView } from './RoutinesPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);
const dataRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .filter((r) => within(r).queryAllByRole('columnheader').length === 0);

const list = (api: ChatApi) =>
  render(
    <Harness>
      <RoutinesView api={api} orgId="o1" isOwner onOpenRoutine={() => {}} />
    </Harness>,
  );
const detail = (api: ChatApi, routineId: string, qc?: QueryClient) =>
  render(
    <Harness {...(qc ? { qc } : {})}>
      <RoutineDetailView
        api={api}
        orgId="o1"
        routineId={routineId}
        isOwner
        onBack={() => {}}
        onOpenTask={() => {}}
      />
    </Harness>,
  );

describe('revisão 1 · rodar agora em rotina com teto diário', () => {
  it('202 com disparo ignorado mostra o motivo, não o toast de sucesso', async () => {
    const base = createFakeChat().api;
    const [first] = await base.routineRuns('o1', 'rt1');
    if (!first) throw new Error('seed sem disparos');
    const api: ChatApi = {
      ...base,
      runRoutine: async () => ({
        ...first,
        status: 'skipped',
        errorCode: 'daily_limit',
        taskId: null,
      }),
    };
    list(api);
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: /Rodar agora Resumo diário/ }));
    expect(
      await screen.findByText(
        new RegExp(T('routineRunStatus_skipped_daily_limit')),
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        T('routineRunToast', { name: 'Resumo diário do #geral' }),
      ),
    ).toBeNull();
  });
});

describe('revisão 2/3 · formulário de edição', () => {
  const edit = async (api: ChatApi, qc: QueryClient) => {
    detail(api, 'rt1', qc);
    click(await screen.findByRole('button', { name: T('routineEdit') }));
    return (await screen.findByLabelText(T('routineName'))) as HTMLInputElement;
  };
  it('refetch em tempo real não apaga o que a pessoa digitou', async () => {
    const fake = createFakeChat();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const nameField = await edit(fake.api, qc);
    type(nameField, 'Digitando…');
    await fake.api.updateRoutine('o1', 'rt1', { taskTitle: 'Título de fora' });
    await qc.invalidateQueries({ queryKey: routineKey('o1', 'rt1') });
    await screen.findAllByText('Título de fora');
    expect(
      (screen.getByLabelText(T('routineName')) as HTMLInputElement).value,
    ).toBe('Digitando…');
  });
  it('sem edição pendente, o formulário acompanha a rotina atualizada', async () => {
    const fake = createFakeChat();
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await edit(fake.api, qc);
    await fake.api.updateRoutine('o1', 'rt1', { name: 'Renomeada fora' });
    await qc.invalidateQueries({ queryKey: routineKey('o1', 'rt1') });
    await waitFor(() =>
      expect(
        (screen.getByLabelText(T('routineName')) as HTMLInputElement).value,
      ).toBe('Renomeada fora'),
    );
  });
  it('salvar sem mexer na agenda não manda cronExpression', async () => {
    const base = createFakeChat().api;
    const updateRoutine = mock(base.updateRoutine);
    const nameField = await edit(
      { ...base, updateRoutine },
      new QueryClient({ defaultOptions: { queries: { retry: false } } }),
    );
    type(nameField, 'Só o nome');
    click(screen.getByRole('button', { name: T('routineSave') }));
    await waitFor(() => expect(updateRoutine).toHaveBeenCalled());
    const patch = updateRoutine.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(patch.name).toBe('Só o nome');
    expect('cronExpression' in patch).toBe(false);
  });
});

describe('revisão 4 · formato do webhook (só informativo)', () => {
  it('seletor GitHub/Genérico muda a ajuda, não é enviado, e o botão diz "Criar e gerar segredo"', async () => {
    const base = createFakeChat().api;
    const createRoutine = mock(base.createRoutine);
    list({ ...base, createRoutine });
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: new RegExp(T('routineNew')) }));
    const d = within(await screen.findByRole('dialog'));
    const next = () =>
      click(d.getByRole('button', { name: T('routineWizNext') }));
    type(d.getByLabelText(T('routineName')), 'Hook');
    click(d.getByRole('radio', { name: T('routineTrigger_webhook') }));
    const group = d.getByRole('radiogroup', { name: T('routineHookFormat') });
    expect(
      (
        within(group).getByRole('radio', {
          name: T('routineHookFormat_github'),
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(d.getByText(T('routineHookFormatHelp_github'))).toBeTruthy();
    click(
      within(group).getByRole('radio', {
        name: T('routineHookFormat_generic'),
      }),
    );
    expect(d.getByText(T('routineHookFormatHelp_generic'))).toBeTruthy();
    expect(d.queryByText(T('routineHookFormatHelp_github'))).toBeNull();
    next();
    next();
    type(d.getByLabelText(T('routineTaskTitle')), 'Tratar');
    type(d.getByLabelText(new RegExp(T('routineCriteria'))), 'Feito');
    next();
    expect(d.queryByRole('button', { name: T('routineCreate') })).toBeNull();
    click(d.getByRole('button', { name: T('routineCreateHook') }));
    await waitFor(() => expect(createRoutine).toHaveBeenCalled());
    const sent = createRoutine.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(JSON.stringify(sent)).not.toMatch(/format|generic|github/i);
  });
});

describe('revisão 5 · acessibilidade', () => {
  it('a lista é uma tabela com cabeçalhos de coluna expostos', async () => {
    list(createFakeChat().api);
    const table = await screen.findByRole('table', {
      name: T('routinesTitle'),
    });
    const heads = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads).toEqual([
      T('routineColRoutine'),
      T('routineColTrigger'),
      T('routineColResponsible'),
      T('routineColNext'),
      T('routineColCap'),
      T('routineColStatus'),
    ]);
    expect(
      within(dataRows(table)[0] as HTMLElement).getAllByRole('cell').length,
    ).toBe(6);
  });
  it('cada célula do histórico leva o rótulo do campo (cartões no celular)', async () => {
    detail(createFakeChat().api, 'rt1');
    const table = await screen.findByRole('table', {
      name: T('routineTabRuns'),
    });
    expect(
      within(
        within(table).getAllByRole('columnheader')[0] as HTMLElement,
      ).getByText(T('routineColDate')),
    ).toBeTruthy();
    const row = within(dataRows(table)[0] as HTMLElement);
    for (const key of [
      'routineColDate',
      'routineColOrigin',
      'routineColTask',
      'routineColStatus',
    ])
      expect(row.getByText(T(key))).toBeTruthy();
  });
  it('erro e dica do campo ficam ligados por aria-describedby', async () => {
    list(createFakeChat().api);
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: new RegExp(T('routineNew')) }));
    const d = within(await screen.findByRole('dialog'));
    const next = () =>
      click(d.getByRole('button', { name: T('routineWizNext') }));
    next();
    const describedText = (el: HTMLElement) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
    expect(describedText(d.getByLabelText(T('routineName')))).toContain(
      T('routineErrRequired'),
    );
    type(d.getByLabelText(T('routineName')), 'Nome');
    next();
    next();
    next();
    expect(describedText(d.getByLabelText(T('routineTaskTitle')))).toContain(
      T('routineErrRequired'),
    );
    const limit = d.getByLabelText(T('routineDailyLimit'));
    expect(describedText(limit)).toContain(
      T('routineDailyLimitHint', { max: 1000 }),
    );
    expect(describedText(d.getByLabelText(T('routineAssignee')))).toContain(
      T('routineAssigneeHint'),
    );
  });
  it('detalhe: h1 → h2, sem pular nível', async () => {
    detail(createFakeChat().api, 'rt1');
    await screen.findByRole('heading', { level: 1 });
    const levels = screen
      .getAllByRole('heading')
      .map((h) => Number(h.tagName.slice(1)));
    expect(levels[0]).toBe(1);
    levels.forEach((level, i) => {
      if (i > 0)
        expect(level - (levels[i - 1] as number)).toBeLessThanOrEqual(1);
    });
    expect(levels).toContain(2);
  });
});

describe('revisão 6 · nits', () => {
  it('critérios repetidos não geram aviso de chave duplicada', async () => {
    const base = createFakeChat().api;
    const [r] = await base.routines('o1');
    if (!r) throw new Error('seed');
    const api: ChatApi = {
      ...base,
      routine: async () => ({ ...r, taskCriteria: ['igual', 'igual'] }),
    };
    const spy = mock((..._a: unknown[]) => {});
    const original = console.error;
    console.error = spy;
    try {
      detail(api, r.id);
      expect((await screen.findAllByText('igual')).length).toBe(2);
    } finally {
      console.error = original;
    }
    expect(spy.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(
      false,
    );
  });
  it('entregas 410 e 500 têm texto próprio', async () => {
    const base = createFakeChat().api;
    const [d] = await base.routineDeliveries('o1', 'rt2');
    if (!d) throw new Error('seed');
    const api: ChatApi = {
      ...base,
      routineDeliveries: async () => [
        { ...d, id: 'x1', httpStatus: 410 },
        { ...d, id: 'x2', httpStatus: 500 },
      ],
    };
    detail(api, 'rt2');
    click(await screen.findByRole('tab', { name: T('routineTabDeliveries') }));
    expect(await screen.findByText(`410 ${T('routineHttp_410')}`)).toBeTruthy();
    expect(screen.getByText(`500 ${T('routineHttp_500')}`)).toBeTruthy();
  });
  it('canal de destino fora da lista do usuário (apagado ou privado) mostra "canal indisponível"', async () => {
    const base = createFakeChat().api;
    const [r] = await base.routines('o1');
    if (!r) throw new Error('seed');
    const api: ChatApi = {
      ...base,
      routine: async () => ({ ...r, destinationChannelId: 'c_gone' }),
    };
    detail(api, r.id);
    expect(
      await screen.findByText(T('routineDestinationRemoved')),
    ).toBeTruthy();
  });
});
