import { describe, expect, it } from 'bun:test';
import { ApiError } from '../chat/api';
import type { RoutineDTO, RoutineRunDTO } from '../chat/types';
import {
  APP_EVENT_KINDS,
  buildRoutineInput,
  buildRoutinePatch,
  cronToPreset,
  emptyRoutineForm,
  filterFieldsFor,
  presetToCron,
  type RoutineFormValues,
  routineErrorKey,
  routineToForm,
  runsToday,
  validateRoutineForm,
  webhookUrl,
} from './model';

const base = (over: Partial<RoutineFormValues> = {}): RoutineFormValues => ({
  ...emptyRoutineForm(),
  name: 'Resumo diário',
  taskTitle: 'Resumir o #geral',
  criteria: 'Posta o resumo\nCita as decisões',
  assignee: 'agent:a3',
  ...over,
});

describe('presets de agenda (R6)', () => {
  it('converte presets em cron de cinco campos', () => {
    expect(presetToCron({ kind: 'daily', hour: 9, minute: 0 })).toBe(
      '0 9 * * *',
    );
    expect(presetToCron({ kind: 'weekdays', hour: 18, minute: 30 })).toBe(
      '30 18 * * 1-5',
    );
    expect(
      presetToCron({ kind: 'weekly', dayOfWeek: 1, hour: 8, minute: 5 }),
    ).toBe('5 8 * * 1');
  });
  it('reconhece o preset a partir do cron salvo; o resto é personalizado', () => {
    expect(cronToPreset('0 9 * * *')).toEqual({
      kind: 'daily',
      hour: 9,
      minute: 0,
    });
    expect(cronToPreset('30 18 * * 1-5')).toEqual({
      kind: 'weekdays',
      hour: 18,
      minute: 30,
    });
    expect(cronToPreset('5 8 * * 1')).toEqual({
      kind: 'weekly',
      dayOfWeek: 1,
      hour: 8,
      minute: 5,
    });
    expect(cronToPreset('*/15 * * * *')).toBeNull();
  });
});

describe('formulário de rotina → corpo da API', () => {
  it('cron: preset vira expressão; nunca manda eventFilter', () => {
    const input = buildRoutineInput(
      base({ repeat: 'weekdays', time: '07:45' }),
      'agent',
    );
    expect(input).toMatchObject({
      name: 'Resumo diário',
      scheduleKind: 'cron',
      cronExpression: '45 7 * * 1-5',
      owner: { kind: 'agent', id: 'a3' },
      assignee: { kind: 'agent', id: 'a3' },
      taskCriteria: ['Posta o resumo', 'Cita as decisões'],
      dailyLimit: 24,
      followUp: 'live',
    });
    expect('eventFilter' in input).toBe(false);
  });
  it('cron personalizado usa a expressão digitada', () => {
    const input = buildRoutineInput(
      base({ repeat: 'custom', cron: ' */10 * * * * ' }),
      'agent',
    );
    expect(input.cronExpression).toBe('*/10 * * * *');
  });
  it('webhook: só filtra por eventos e não manda cron', () => {
    const input = buildRoutineInput(
      base({ kind: 'webhook', events: ['pull_request.opened'] }),
      'agent',
    );
    expect(input.scheduleKind).toBe('webhook');
    expect(input.eventFilter).toEqual({ events: ['pull_request.opened'] });
    expect('cronExpression' in input).toBe(false);
  });
  it('webhook sem filtro manda eventFilter vazio (aceita tudo)', () => {
    expect(
      buildRoutineInput(base({ kind: 'webhook' }), 'agent').eventFilter,
    ).toEqual({});
  });
  it('evento do app: só os campos que o servidor aceita para aquele evento', () => {
    const task = buildRoutineInput(
      base({
        kind: 'app_event',
        appEvent: 'task.completed',
        filterTeamId: 'tm1',
        filterAgentId: 'a1',
        filterAssigneeId: 'm1',
        filterChannelId: 'c1',
        keyword: 'urgente',
      }),
      'agent',
    );
    expect(task.eventFilter).toEqual({
      events: ['task.completed'],
      teamId: 'tm1',
      agentId: 'a1',
      assigneeId: 'm1',
    });
    const msg = buildRoutineInput(
      base({
        kind: 'app_event',
        appEvent: 'message.created',
        filterChannelId: 'c1',
        keyword: ' urgente ',
        filterTeamId: 'tm1',
      }),
      'agent',
    );
    expect(msg.eventFilter).toEqual({
      events: ['message.created'],
      channelId: 'c1',
      keyword: 'urgente',
    });
    const add = buildRoutineInput(
      base({
        kind: 'app_event',
        appEvent: 'agent.added_to_team',
        filterTeamId: 'tm1',
        keyword: 'x',
      }),
      'agent',
    );
    expect(add.eventFilter).toEqual({
      events: ['agent.added_to_team'],
      teamId: 'tm1',
    });
  });
  it('responsável time vira dono time; destino e teto opcionais', () => {
    const input = buildRoutineInput(
      base({
        assignee: 'team:tm1',
        destinationChannelId: 'c1',
        dailyLimit: '10',
        followUp: { mode: 'checkups', interval: 30 },
      }),
      'team',
    );
    expect(input.owner).toEqual({ kind: 'team', id: 'tm1' });
    expect(input.destinationChannelId).toBe('c1');
    expect(input.dailyLimit).toBe(10);
    expect(input.followUp).toBe('checkups');
    expect(input.followUpInterval).toBe(30);
  });
  it('o patch não leva dono nem tipo de gatilho', () => {
    const patch = buildRoutinePatch(base({ destinationChannelId: '' }));
    expect('owner' in patch).toBe(false);
    expect('scheduleKind' in patch).toBe(false);
    expect(patch.destinationChannelId).toBeNull();
    expect(patch.name).toBe('Resumo diário');
  });
});

describe('validação espelha o servidor', () => {
  it('nome, título, critérios e responsável são obrigatórios', () => {
    const errors = validateRoutineForm(
      base({ name: ' ', taskTitle: '', criteria: '\n  \n', assignee: '' }),
    );
    expect(Object.keys(errors).sort()).toEqual([
      'assignee',
      'criteria',
      'name',
      'taskTitle',
    ]);
  });
  it('até 20 critérios de 500 caracteres; título 200; nome 120; teto 1–1000', () => {
    expect(
      validateRoutineForm(
        base({ criteria: Array.from({ length: 21 }, () => 'x').join('\n') }),
      ).criteria,
    ).toBe('max');
    expect(
      validateRoutineForm(base({ criteria: 'x'.repeat(501) })).criteria,
    ).toBe('long');
    expect(
      validateRoutineForm(base({ taskTitle: 'x'.repeat(201) })).taskTitle,
    ).toBe('long');
    expect(validateRoutineForm(base({ name: 'x'.repeat(121) })).name).toBe(
      'long',
    );
    expect(validateRoutineForm(base({ dailyLimit: '0' })).dailyLimit).toBe(
      'range',
    );
    expect(validateRoutineForm(base({ dailyLimit: '1001' })).dailyLimit).toBe(
      'range',
    );
    expect(validateRoutineForm(base({ dailyLimit: '1.5' })).dailyLimit).toBe(
      'range',
    );
    expect(validateRoutineForm(base({ dailyLimit: '1000' })).dailyLimit).toBe(
      undefined,
    );
  });
  it('cron personalizado precisa de cinco campos; horário válido', () => {
    expect(
      validateRoutineForm(base({ repeat: 'custom', cron: '* * *' })).cron,
    ).toBe('fields');
    expect(
      validateRoutineForm(base({ repeat: 'custom', cron: '0 9 * * 1-5' })).cron,
    ).toBeUndefined();
    expect(validateRoutineForm(base({ time: '' })).time).toBe('required');
  });
  it('webhook: filtros de evento até 50 itens de 100 caracteres', () => {
    expect(
      validateRoutineForm(base({ kind: 'webhook', events: ['x'.repeat(101)] }))
        .events,
    ).toBe('long');
    expect(
      validateRoutineForm(
        base({
          kind: 'webhook',
          events: Array.from({ length: 51 }, (_, i) => `e${i}`),
        }),
      ).events,
    ).toBe('max');
  });
  it('palavra-chave só em message.created, até 200 caracteres', () => {
    expect(
      validateRoutineForm(
        base({
          kind: 'app_event',
          appEvent: 'message.created',
          keyword: 'x'.repeat(201),
        }),
      ).keyword,
    ).toBe('long');
    expect(
      validateRoutineForm(
        base({ kind: 'app_event', appEvent: 'task.created', keyword: 'x' }),
      ).keyword,
    ).toBeUndefined();
  });
  it('cada evento mostra só os filtros que casam (servidor rejeita filtro que nunca casa)', () => {
    expect(APP_EVENT_KINDS).toEqual([
      'task.created',
      'task.completed',
      'task.blocked',
      'task.overdue',
      'message.created',
      'agent.added_to_team',
      'whatsapp.message.received',
    ]);
    // WhatsApp R7 (GUI-50): mensagem do WhatsApp casa só por palavra-chave.
    expect(filterFieldsFor('whatsapp.message.received')).toEqual(['keyword']);
    expect(
      validateRoutineForm(
        base({
          kind: 'app_event',
          appEvent: 'whatsapp.message.received',
          keyword: 'x'.repeat(201),
        }),
      ).keyword,
    ).toBe('long');
    expect(filterFieldsFor('task.overdue')).toEqual([
      'teamId',
      'agentId',
      'assigneeId',
    ]);
    expect(filterFieldsFor('message.created')).toEqual([
      'channelId',
      'keyword',
    ]);
    expect(filterFieldsFor('agent.added_to_team')).toEqual([
      'teamId',
      'agentId',
    ]);
  });
});

const routine = (over: Partial<RoutineDTO> = {}): RoutineDTO => ({
  id: 'rt1',
  orgId: 'o1',
  name: 'Resumo',
  ownerKind: 'agent',
  ownerAgentId: 'a3',
  ownerTeamId: null,
  createdByMemberId: 'm1',
  enabled: true,
  timezone: 'America/Sao_Paulo',
  scheduleKind: 'cron',
  cronExpression: '30 8 * * 1',
  destinationChannelId: 'c1',
  taskTitle: 'Resumir',
  taskDescription: 'desc',
  taskCriteria: ['a', 'b'],
  eventFilter: {},
  assigneeKind: 'team',
  assigneeAgentId: null,
  assigneeTeamId: 'tm1',
  followUp: 'checkups',
  followUpInterval: 30,
  dailyLimit: 12,
  lastScheduledAt: null,
  nextRunAt: null,
  deletedAt: null,
  createdAt: '2026-11-20T12:00:00.000Z',
  updatedAt: '2026-11-20T12:00:00.000Z',
  ...over,
});

describe('DTO → formulário', () => {
  it('cron de preset volta como preset com horário e dia', () => {
    const f = routineToForm(routine());
    expect(f).toMatchObject({
      repeat: 'weekly',
      time: '08:30',
      dayOfWeek: 1,
      assignee: 'team:tm1',
      destinationChannelId: 'c1',
      criteria: 'a\nb',
      dailyLimit: '12',
      followUp: { mode: 'checkups', interval: 30 },
    });
  });
  it('cron fora dos presets vira personalizado; filtros de evento voltam', () => {
    expect(
      routineToForm(routine({ cronExpression: '*/5 * * * *' })),
    ).toMatchObject({ repeat: 'custom', cron: '*/5 * * * *' });
    const evt = routineToForm(
      routine({
        scheduleKind: 'app_event',
        cronExpression: null,
        eventFilter: {
          events: ['message.created'],
          channelId: 'c2',
          keyword: 'ajuda',
        },
      }),
    );
    expect(evt).toMatchObject({
      kind: 'app_event',
      appEvent: 'message.created',
      filterChannelId: 'c2',
      keyword: 'ajuda',
    });
    const hook = routineToForm(
      routine({
        scheduleKind: 'webhook',
        cronExpression: null,
        eventFilter: { events: ['push'] },
      }),
    );
    expect(hook.events).toEqual(['push']);
  });
});

describe('erros por código', () => {
  it('mapeia status e código para chaves de i18n', () => {
    expect(routineErrorKey(new ApiError(403, 'not_member'))).toBe(
      'routineErrForbidden',
    );
    expect(routineErrorKey(new ApiError(404, 'not_found'))).toBe(
      'routineErrNotFound',
    );
    expect(routineErrorKey(new ApiError(409, 'conflict'))).toBe(
      'routineErrRunExists',
    );
    expect(routineErrorKey(new ApiError(400, 'invalid_routine_kind'))).toBe(
      'routineErrKind',
    );
    expect(
      routineErrorKey(
        new ApiError(400, 'invalid_body', 'Invalid cron expression'),
      ),
    ).toBe('routineErrCron');
    expect(
      routineErrorKey(
        new ApiError(400, 'invalid_body', 'Paused routines cannot run'),
      ),
    ).toBe('routineErrPaused');
    expect(
      routineErrorKey(
        new ApiError(
          400,
          'invalid_body',
          'Event filter "keyword" can never match the selected events',
        ),
      ),
    ).toBe('routineErrFilter');
    expect(routineErrorKey(new ApiError(400, 'invalid_body'))).toBe(
      'routineErrInvalid',
    );
    expect(routineErrorKey(new Error('rede'))).toBe('routineErrGeneric');
  });
});

describe('auxiliares', () => {
  it('URL do webhook é /hooks/<id> na origem atual', () => {
    expect(webhookUrl('https://app.exemplo.dev', 'rt1')).toBe(
      'https://app.exemplo.dev/hooks/rt1',
    );
  });
  it('"hoje" conta disparos não ignorados no dia local da rotina', () => {
    const run = (
      scheduledFor: string,
      status: RoutineRunDTO['status'] = 'created',
    ): RoutineRunDTO => ({
      id: scheduledFor + status,
      routineId: 'rt1',
      scheduledFor,
      startedAt: scheduledFor,
      finishedAt: null,
      status,
      taskId: null,
      errorCode: null,
      attempts: 0,
      triggerKind: 'schedule',
      eventDepth: 0,
      createdAt: scheduledFor,
    });
    const now = new Date('2026-11-25T15:00:00.000Z');
    const runs = [
      run('2026-11-25T12:00:00.000Z'),
      run('2026-11-25T13:00:00.000Z', 'skipped'),
      run('2026-11-25T02:00:00.000Z'), // 24/11 23:00 em São Paulo
      run('2026-11-24T12:00:00.000Z'),
    ];
    expect(runsToday(runs, 'America/Sao_Paulo', now)).toBe(1);
  });
});

describe('revisão · patch de edição e eventos do app', () => {
  it('compara com a versão que o formulário carregou, não com a mais recente', () => {
    const loaded = routine({ cronExpression: '30 8 * * 1' });
    const changedByOther = routine({ cronExpression: '0 9 * * 1' });
    const formValues = { ...routineToForm(loaded), name: 'Só renomeei' };
    const patch = buildRoutinePatch(
      formValues,
      changedByOther,
      routineToForm(loaded),
    );
    expect('cronExpression' in patch).toBe(false);
  });
  it('o patch só leva cronExpression quando a agenda mudou', () => {
    const current = routine({ cronExpression: '30 8 * * 1' });
    const same = buildRoutinePatch(routineToForm(current), current);
    expect('cronExpression' in same).toBe(false);
    const changed = buildRoutinePatch(
      { ...routineToForm(current), time: '10:00' },
      current,
    );
    expect(changed.cronExpression).toBe('0 10 * * 1');
    const renamed = buildRoutinePatch(
      { ...routineToForm(current), name: 'Outro nome' },
      current,
    );
    expect('cronExpression' in renamed).toBe(false);
    expect(renamed.name).toBe('Outro nome');
  });
  it('rotina de evento do app com vários eventos mantém todos ao salvar', () => {
    const current = routine({
      scheduleKind: 'app_event',
      cronExpression: null,
      eventFilter: {
        events: ['task.completed', 'task.blocked', 'task.overdue'],
        teamId: 'tm1',
      },
    });
    const patch = buildRoutinePatch(routineToForm(current), current);
    expect(patch.eventFilter?.events).toEqual([
      'task.completed',
      'task.blocked',
      'task.overdue',
    ]);
    expect(patch.eventFilter?.teamId).toBe('tm1');
  });
});
