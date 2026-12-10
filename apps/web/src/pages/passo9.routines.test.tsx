import '../testDom';
import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { ApiError, type ChatApi } from '../chat/api';
import { createFakeChat } from '../chat/fakes';
import { Harness, T } from '../testShell';
import { RoutineDetailView, RoutinesView } from './RoutinesPage';

const { cleanup, fireEvent, render, waitFor, within } = await import(
  '@testing-library/react'
);
const screen = within(document.body);
/** Linhas de dados de uma tabela ARIA (sem a linha de cabeçalho). */
const dataRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .filter((r) => within(r).queryAllByRole('columnheader').length === 0);
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });
const click = (el: HTMLElement) => fireEvent.click(el);

const list = (
  api: ChatApi,
  props: Partial<Parameters<typeof RoutinesView>[0]> = {},
) =>
  render(
    <Harness>
      <RoutinesView
        api={api}
        orgId="o1"
        isOwner
        onOpenRoutine={() => {}}
        {...props}
      />
    </Harness>,
  );
const detail = (
  api: ChatApi,
  routineId: string,
  props: Partial<Parameters<typeof RoutineDetailView>[0]> = {},
) =>
  render(
    <Harness>
      <RoutineDetailView
        api={api}
        orgId="o1"
        routineId={routineId}
        isOwner
        onBack={() => {}}
        onOpenTask={() => {}}
        {...props}
      />
    </Harness>,
  );
const fake = () => createFakeChat().api;

describe('A14 · lista de rotinas', () => {
  it('tabela com gatilho, responsável, próxima execução, teto e status', async () => {
    list(fake());
    const rows = dataRows(
      await screen.findByRole('table', { name: T('routinesTitle') }),
    );
    expect(rows.length).toBeGreaterThanOrEqual(3);
    const first = within(rows[0] as HTMLElement);
    expect(first.getByText('Resumo diário do #geral')).toBeTruthy();
    expect(first.getByText(T('routineTrigger_cron'))).toBeTruthy();
    expect(first.getByText('Yardie')).toBeTruthy();
    expect(first.getByText(T('routineStatusActive'))).toBeTruthy();
    expect(first.getByText(T('routineCap', { n: 24 }))).toBeTruthy();
    expect(screen.getByText(T('routineStatusPaused'))).toBeTruthy();
  });
  it('carregando: skeleton com aria-busy', () => {
    list({ ...fake(), routines: () => new Promise(() => {}) });
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
  it('erro: alerta com "Tentar de novo" que recarrega', async () => {
    let calls = 0;
    const base = fake();
    list({
      ...base,
      routines: async (o) => {
        if (++calls === 1) throw new ApiError(500);
        return base.routines(o);
      },
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('routinesLoadFailed'),
    );
    click(screen.getByRole('button', { name: new RegExp(T('retry')) }));
    expect(await screen.findByText('Resumo diário do #geral')).toBeTruthy();
  });
  it('vazio: dono vê "Criar primeira rotina"; membro vê o pedido ao dono', async () => {
    const empty = { ...fake(), routines: async () => [] };
    const { unmount } = list(empty);
    expect(await screen.findByText(T('routinesEmptyTitle'))).toBeTruthy();
    expect(
      screen.getByRole('button', { name: new RegExp(T('routineCreateFirst')) }),
    ).toBeTruthy();
    unmount();
    list(empty, { isOwner: false });
    await screen.findByText(T('routinesEmptyTitle'));
    expect(screen.queryByRole('button', { name: /Nova rotina/ })).toBeNull();
    expect(screen.getByText(T('routinesEmptyAsk'))).toBeTruthy();
  });
  it('membro vê a lista sem nenhuma ação de dono', async () => {
    list(fake(), { isOwner: false });
    await screen.findByText('Resumo diário do #geral');
    expect(screen.getByRole('note').textContent).toContain(
      T('routinesOwnerOnly'),
    );
    expect(
      screen.queryByRole('button', { name: new RegExp(T('routineNew')) }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: /Pausar|Retomar|Rodar agora/ }),
    ).toBeNull();
  });
  it('clicar na linha ou no nome (botão, alcançável por teclado) abre o detalhe', async () => {
    const onOpenRoutine = mock((_: string) => {});
    list(fake(), { onOpenRoutine });
    const row = dataRows(
      await screen.findByRole('table', { name: T('routinesTitle') }),
    )[0] as HTMLElement;
    click(within(row).getByRole('button', { name: 'Resumo diário do #geral' }));
    expect(onOpenRoutine).toHaveBeenCalledTimes(1);
    click(row);
    expect(onOpenRoutine).toHaveBeenCalledTimes(2);
    expect(onOpenRoutine).toHaveBeenLastCalledWith('rt1');
  });
  it('pausar e retomar chamam a API e avisam com toast', async () => {
    const base = fake();
    const pauseRoutine = mock(base.pauseRoutine);
    const resumeRoutine = mock(base.resumeRoutine);
    list({ ...base, pauseRoutine, resumeRoutine });
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: /Pausar Resumo diário/ }));
    await waitFor(() => expect(pauseRoutine).toHaveBeenCalledWith('o1', 'rt1'));
    expect(
      await screen.findByText(
        T('routinePausedToast', { name: 'Resumo diário do #geral' }),
      ),
    ).toBeTruthy();
    click(
      await screen.findByRole('button', {
        name: /Retomar Revisar ao concluir/,
      }),
    );
    await waitFor(() =>
      expect(resumeRoutine).toHaveBeenCalledWith('o1', 'rt3'),
    );
  });
  it('rodar agora: chama a API; desligado quando pausada', async () => {
    const base = fake();
    const runRoutine = mock(base.runRoutine);
    list({ ...base, runRoutine });
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: /Rodar agora Resumo diário/ }));
    await waitFor(() => expect(runRoutine).toHaveBeenCalledWith('o1', 'rt1'));
    expect(
      (
        screen.getByRole('button', {
          name: /Rodar agora Revisar ao concluir/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
  it('403 ao pausar vira aviso em português', async () => {
    list({
      ...fake(),
      pauseRoutine: async () => {
        throw new ApiError(403, 'not_member');
      },
    });
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: /Pausar Resumo diário/ }));
    expect(await screen.findByText(T('routineErrForbidden'))).toBeTruthy();
  });
  it('409 ao rodar agora vira aviso de execução repetida', async () => {
    list({
      ...fake(),
      runRoutine: async () => {
        throw new ApiError(409, 'conflict');
      },
    });
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: /Rodar agora Resumo diário/ }));
    expect(await screen.findByText(T('routineErrRunExists'))).toBeTruthy();
  });
});

describe('A14/A16 · criar rotina (modal)', () => {
  const open = async (api: ChatApi) => {
    list(api);
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: new RegExp(T('routineNew')) }));
    return screen.findByRole('dialog');
  };
  // assistente em etapas: 1 Gatilho · 2 Destino · 3 Tarefa · 4 Revisão
  const fillTemplate = (dialog: HTMLElement) => {
    const d = within(dialog);
    type(d.getByLabelText(T('routineName')), 'Faxina');
    return d;
  };
  const next = (d: ReturnType<typeof within>) =>
    click(d.getByRole('button', { name: T('routineWizNext') }));
  /** Do gatilho até a etapa da tarefa, preenchida. */
  const toTask = (d: ReturnType<typeof within>) => {
    next(d);
    next(d);
    type(d.getByLabelText(T('routineTaskTitle')), 'Limpar a casa');
    type(
      d.getByLabelText(new RegExp(T('routineCriteria'))),
      'Casa limpa\nLixo fora',
    );
  };
  it('agenda: preset diário com horário vira cron; mostra o fuso e o aviso de disparo perdido', async () => {
    const base = fake();
    const createRoutine = mock(base.createRoutine);
    const dialog = await open({ ...base, createRoutine });
    const d = fillTemplate(dialog);
    expect(d.getByText(T('routineMissedNote'))).toBeTruthy();
    type(d.getByLabelText(T('routineTime')), '07:30');
    toTask(d);
    next(d);
    expect(d.getByText('Faxina')).toBeTruthy();
    click(d.getByRole('button', { name: T('routineCreate') }));
    await waitFor(() => expect(createRoutine).toHaveBeenCalled());
    expect(createRoutine.mock.calls[0]?.[1]).toMatchObject({
      name: 'Faxina',
      scheduleKind: 'cron',
      cronExpression: '30 7 * * *',
      taskTitle: 'Limpar a casa',
      taskCriteria: ['Casa limpa', 'Lixo fora'],
      owner: { kind: 'agent', id: 'a1' },
      assignee: { kind: 'agent', id: 'a1' },
      dailyLimit: 24,
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('cron personalizado inválido bloqueia o envio com erro no campo', async () => {
    const base = fake();
    const createRoutine = mock(base.createRoutine);
    const dialog = await open({ ...base, createRoutine });
    const d = fillTemplate(dialog);
    click(d.getByRole('radio', { name: T('routineRepeat_custom') }));
    type(d.getByLabelText(new RegExp(T('routineCron'))), '* * *');
    next(d);
    expect(
      (await d.findAllByRole('alert')).some(
        (a) => a.textContent === T('routineErrCronFields'),
      ),
    ).toBe(true);
    expect(createRoutine).not.toHaveBeenCalled();
  });
  it('campos obrigatórios vazios: alertas e nada enviado', async () => {
    const base = fake();
    const createRoutine = mock(base.createRoutine);
    const dialog = await open({ ...base, createRoutine });
    const d = within(dialog);
    next(d);
    expect((await d.findAllByRole('alert')).length).toBeGreaterThanOrEqual(1);
    expect(d.getByText(T('routineWizFixErrors'))).toBeTruthy();
    type(d.getByLabelText(T('routineName')), 'Faxina');
    next(d);
    next(d);
    next(d);
    expect((await d.findAllByRole('alert')).length).toBeGreaterThanOrEqual(2);
    expect(createRoutine).not.toHaveBeenCalled();
  });
  it('erro do servidor por código aparece no modal e o modal continua aberto', async () => {
    const base = fake();
    const dialog = await open({
      ...base,
      createRoutine: async () => {
        throw new ApiError(400, 'invalid_body', 'Invalid cron expression');
      },
    });
    const d = fillTemplate(dialog);
    toTask(d);
    next(d);
    click(d.getByRole('button', { name: T('routineCreate') }));
    expect(await d.findByText(T('routineErrCron'))).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
  it('webhook: filtro por chips; o segredo aparece uma única vez após criar', async () => {
    const base = fake();
    const createRoutine = mock(base.createRoutine);
    const dialog = await open({ ...base, createRoutine });
    const d = fillTemplate(dialog);
    click(d.getByRole('radio', { name: T('routineTrigger_webhook') }));
    expect(d.getByText(T('routineHookUntrusted'))).toBeTruthy();
    expect(d.getByText(T('routineHookUrlAfterSave'))).toBeTruthy();
    type(d.getByLabelText(T('routineEventNew')), 'pull_request.opened');
    click(d.getByRole('button', { name: T('routineEventAdd') }));
    expect(d.getByText('pull_request.opened')).toBeTruthy();
    toTask(d);
    next(d);
    click(d.getByRole('button', { name: T('routineCreateHook') }));
    await waitFor(() => expect(createRoutine).toHaveBeenCalled());
    expect(createRoutine.mock.calls[0]?.[1]).toMatchObject({
      scheduleKind: 'webhook',
      eventFilter: { events: ['pull_request.opened'] },
    });
    const secret = await screen.findByRole('dialog', {
      name: T('routineSecretTitle'),
    });
    expect(within(secret).getByText('whsec_fake')).toBeTruthy();
    expect(within(secret).getByText(/\/hooks\/rt_new/)).toBeTruthy();
    click(within(secret).getByRole('button', { name: T('routineSecretDone') }));
    await waitFor(() => expect(screen.queryByText('whsec_fake')).toBeNull());
  });
  it('evento do app: a palavra-chave só existe em mensagem; tarefa pede time/agente/responsável', async () => {
    const base = fake();
    const createRoutine = mock(base.createRoutine);
    const dialog = await open({ ...base, createRoutine });
    const d = fillTemplate(dialog);
    click(d.getByRole('radio', { name: T('routineTrigger_app_event') }));
    expect(d.getByLabelText(new RegExp(T('routineFilterTeam')))).toBeTruthy();
    expect(
      d.queryByLabelText(new RegExp(T('routineFilterKeyword'))),
    ).toBeNull();
    type(d.getByLabelText(T('routineAppEvent')), 'message.created');
    expect(d.queryByLabelText(new RegExp(T('routineFilterTeam')))).toBeNull();
    type(d.getByLabelText(new RegExp(T('routineFilterKeyword'))), 'urgente');
    expect(d.getByText(T('routineLoopNote'))).toBeTruthy();
    toTask(d);
    next(d);
    click(d.getByRole('button', { name: T('routineCreate') }));
    await waitFor(() => expect(createRoutine).toHaveBeenCalled());
    expect(createRoutine.mock.calls[0]?.[1]).toMatchObject({
      scheduleKind: 'app_event',
      eventFilter: { events: ['message.created'], keyword: 'urgente' },
    });
  });
});

describe('A14/A16 · detalhe da rotina', () => {
  it('resumo, modelo de tarefa e histórico de disparos com link da tarefa', async () => {
    const onOpenTask = mock((_: string) => {});
    detail(fake(), 'rt1', { onOpenTask });
    expect(
      await screen.findByRole('heading', { name: 'Resumo diário do #geral' }),
    ).toBeTruthy();
    expect(screen.getByText('Resumir o #geral de ontem')).toBeTruthy();
    expect(screen.getByText('Posta o resumo')).toBeTruthy();
    expect(screen.getByRole('tab', { name: T('routineTabRuns') })).toBeTruthy();
    expect(
      screen.queryByRole('tab', { name: T('routineTabDeliveries') }),
    ).toBeNull();
    click(await screen.findByRole('button', { name: /#t142/ }));
    expect(onOpenTask).toHaveBeenCalledWith('t142');
    expect(
      screen.getByText(T('routineRunStatus_skipped_daily_limit')),
    ).toBeTruthy();
  });
  it('disparos vazios e erro do histórico têm estado próprio', async () => {
    const base = fake();
    const { unmount } = detail({ ...base, routineRuns: async () => [] }, 'rt1');
    expect(await screen.findByText(T('routineRunsEmptyTitle'))).toBeTruthy();
    unmount();
    detail(
      {
        ...base,
        routineRuns: async () => {
          throw new ApiError(500);
        },
      },
      'rt1',
    );
    expect(
      (await screen.findAllByRole('alert')).some((a) =>
        a.textContent?.includes(T('routineHistoryFailed')),
      ),
    ).toBe(true);
  });
  it('rotina inexistente: mensagem e volta', async () => {
    detail(
      {
        ...fake(),
        routine: async () => {
          throw new ApiError(404, 'not_found');
        },
      },
      'zz',
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      T('routineErrNotFound'),
    );
  });
  it('webhook: URL /hooks/<id>, segredo mascarado, entregas (últimas 50) sem corpo', async () => {
    detail(fake(), 'rt2');
    expect(
      await screen.findByText(`POST ${location.origin}/hooks/rt2`),
    ).toBeTruthy();
    expect(screen.getByText(T('routineSecretSet'))).toBeTruthy();
    click(screen.getByRole('tab', { name: T('routineTabDeliveries') }));
    const tableEl = await screen.findByRole('table', {
      name: T('routineTabDeliveries'),
    });
    const table = within(tableEl);
    expect(dataRows(tableEl).length).toBe(4);
    expect(table.getAllByText(/^202 /).length).toBe(2);
    expect(table.getByText(/^401 /)).toBeTruthy();
    expect(table.getByText(/^429 /)).toBeTruthy();
    expect(table.getByText('pull_request.opened')).toBeTruthy();
    expect(
      screen.getByText(T('routineDeliveriesNote', { n: 50 })),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sha256|whsec_/);
  });
  it('copiar a URL usa a área de transferência e avisa', async () => {
    const writeText = mock(async (_: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    detail(fake(), 'rt2');
    click(await screen.findByRole('button', { name: T('routineCopyUrl') }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${location.origin}/hooks/rt2`),
    );
    expect(await screen.findByText(T('routineUrlCopied'))).toBeTruthy();
  });
  it('girar o segredo pede confirmação e mostra o novo valor uma só vez', async () => {
    const base = fake();
    const rotateWebhookSecret = mock(base.rotateWebhookSecret);
    detail({ ...base, rotateWebhookSecret }, 'rt2');
    click(await screen.findByRole('button', { name: T('routineRotate') }));
    const confirm = await screen.findByRole('alertdialog');
    expect(rotateWebhookSecret).not.toHaveBeenCalled();
    click(
      within(confirm).getByRole('button', { name: T('routineRotateConfirm') }),
    );
    const secret = await screen.findByRole('dialog', {
      name: T('routineSecretTitle'),
    });
    expect(within(secret).getByText('whsec_rotated')).toBeTruthy();
    click(within(secret).getByRole('button', { name: T('routineSecretDone') }));
    await waitFor(() => expect(screen.queryByText('whsec_rotated')).toBeNull());
  });
  it('pausar, retomar e rodar agora no detalhe; pausada mostra a faixa', async () => {
    const base = fake();
    const runRoutine = mock(base.runRoutine);
    detail({ ...base, runRoutine }, 'rt1');
    click(
      await screen.findByRole('button', {
        name: new RegExp(T('routineRunNow')),
      }),
    );
    await waitFor(() => expect(runRoutine).toHaveBeenCalledWith('o1', 'rt1'));
    cleanup();
    detail(base, 'rt3');
    expect(
      (await screen.findByText(T('routinePausedBanner'))).textContent,
    ).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: new RegExp(T('routineRunNow')),
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
  it('membro não vê Editar, Pausar nem Rodar agora; o segredo não tem ações', async () => {
    detail(fake(), 'rt2', { isOwner: false });
    await screen.findByRole('heading', { name: /PR aberto/ });
    expect(screen.queryByRole('button', { name: T('routineEdit') })).toBeNull();
    expect(
      screen.queryByRole('button', { name: new RegExp(T('routineRunNow')) }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: T('routineRotate') }),
    ).toBeNull();
  });
});

describe('A14 · editar no painel direito', () => {
  it('abre o formulário preenchido, salva o patch e atualiza', async () => {
    const base = fake();
    const updateRoutine = mock(base.updateRoutine);
    detail({ ...base, updateRoutine }, 'rt1');
    click(await screen.findByRole('button', { name: T('routineEdit') }));
    const nameField = (await screen.findByLabelText(
      T('routineName'),
    )) as HTMLInputElement;
    expect(nameField.value).toBe('Resumo diário do #geral');
    expect(screen.getAllByText(/America\/Sao_Paulo/).length).toBeGreaterThan(0);
    type(nameField, 'Resumo novo');
    click(screen.getByRole('button', { name: T('routineSave') }));
    await waitFor(() => expect(updateRoutine).toHaveBeenCalled());
    const patch = updateRoutine.mock.calls[0]?.[2] as Record<string, unknown>;
    expect(patch.name).toBe('Resumo novo');
    expect('owner' in patch).toBe(false);
    expect('scheduleKind' in patch).toBe(false);
  });
  it('excluir pede confirmação (zona de perigo)', async () => {
    const base = fake();
    const deleteRoutine = mock(base.deleteRoutine);
    const onBack = mock(() => {});
    detail({ ...base, deleteRoutine }, 'rt1', { onBack });
    click(await screen.findByRole('button', { name: T('routineEdit') }));
    click(await screen.findByRole('button', { name: T('routineDelete') }));
    const confirm = await screen.findByRole('alertdialog');
    expect(deleteRoutine).not.toHaveBeenCalled();
    click(
      within(confirm).getByRole('button', { name: T('routineDeleteConfirm') }),
    );
    await waitFor(() =>
      expect(deleteRoutine).toHaveBeenCalledWith('o1', 'rt1'),
    );
    await waitFor(() => expect(onBack).toHaveBeenCalled());
  });
});

describe('fuso da organização no formulário de nova rotina', () => {
  it('mostra o fuso real da organização, não só "usa o fuso da organização"', async () => {
    const api = createFakeChat().api;
    api.orgSettings = async () => ({ timezone: 'America/Sao_Paulo' });
    list(api);
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: new RegExp(T('routineNew')) }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(
        T('routineTimezoneOrg', { tz: 'America/Sao_Paulo' }),
      ),
    ).toBeTruthy();
  });

  it('se o fuso da organização não carrega, avisa que vem de Configurações em vez de "…"', async () => {
    const api = createFakeChat().api;
    api.orgSettings = async () => {
      throw new Error('boom');
    };
    list(api);
    await screen.findByText('Resumo diário do #geral');
    click(screen.getByRole('button', { name: new RegExp(T('routineNew')) }));
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(T('routineTimezoneFromSettings')),
    ).toBeTruthy();
    expect(within(dialog).queryByText(/…/)).toBeNull();
  });
});
