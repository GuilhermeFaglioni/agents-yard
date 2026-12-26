import { ApiError, type RoutineInput, type RoutinePatch } from '../chat/api';
import type {
  ChannelDisplay,
  FollowUpInterval,
  FollowUpMode,
  RoutineDTO,
  RoutineEventFilter,
  RoutineRunDTO,
  RoutineScheduleKind,
} from '../chat/types';
import type { FollowUpValue } from '../components/FollowUpPicker';
import { DEFAULT_FOLLOW_UP_INTERVAL } from '../tasks/followUp';

export const MAX_NAME = 120;
export const MAX_TITLE = 200;
export const MAX_DESCRIPTION = 20_000;
export const MAX_CRITERIA = 20;
export const MAX_CRITERION = 500;
export const MAX_EVENTS = 50;
export const MAX_EVENT = 100;
export const MAX_KEYWORD = 200;
export const DEFAULT_DAILY_LIMIT = 24;
export const MAX_DAILY_LIMIT = 1000;

/** Presets (R6): viram cron explícito. `weekly` guarda o dia da semana (0 = domingo … 6 = sábado). */
export type Preset =
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  | { kind: 'weekly'; dayOfWeek: number; hour: number; minute: number };

export function presetToCron(p: Preset): string {
  if (p.kind === 'daily') return `${p.minute} ${p.hour} * * *`;
  if (p.kind === 'weekdays') return `${p.minute} ${p.hour} * * 1-5`;
  return `${p.minute} ${p.hour} * * ${p.dayOfWeek}`;
}

/** Reconhece o cron gerado pelos presets; qualquer outro é "personalizado" (`null`). */
export function cronToPreset(cron: string): Preset | null {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron.trim());
  if (!m) return null;
  const minute = Number(m[1]);
  const hour = Number(m[2]);
  if (minute > 59 || hour > 23) return null;
  if (m[3] === '*') return { kind: 'daily', hour, minute };
  if (m[3] === '1-5') return { kind: 'weekdays', hour, minute };
  return { kind: 'weekly', dayOfWeek: Number(m[3]), hour, minute };
}

export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'custom';

/** Eventos internos (R8); o servidor filtra por estes nomes. */
export const APP_EVENT_KINDS = [
  'task.created',
  'task.completed',
  'task.blocked',
  'task.overdue',
  'message.created',
  'agent.added_to_team',
  'whatsapp.message.received',
] as const;
export type AppEventKind = (typeof APP_EVENT_KINDS)[number];
export type FilterField =
  | 'teamId'
  | 'agentId'
  | 'assigneeId'
  | 'channelId'
  | 'keyword';

/**
 * Filtros que casam em cada evento (tabela do R8). O servidor recusa filtro que nunca casa
 * (`keyword` fora de mensagem), então a tela só oferece estes.
 */
export function filterFieldsFor(kind: AppEventKind): FilterField[] {
  if (kind === 'message.created') return ['channelId', 'keyword'];
  // WhatsApp (GUI-50): o evento só traz texto; o servidor casa por palavra-chave.
  if (kind === 'whatsapp.message.received') return ['keyword'];
  if (kind === 'agent.added_to_team') return ['teamId', 'agentId'];
  return ['teamId', 'agentId', 'assigneeId'];
}

export type RoutineFormValues = {
  name: string;
  kind: RoutineScheduleKind;
  repeat: Repeat;
  /** `HH:MM`. */
  time: string;
  dayOfWeek: number;
  cron: string;
  /** Webhook: filtros por nome de evento (ex.: `pull_request.opened`). */
  events: string[];
  appEvent: AppEventKind;
  /** Outros eventos do mesmo filtro (rotina criada por API com vários): preservados ao salvar. */
  appEventsRest: string[];
  filterTeamId: string;
  filterAgentId: string;
  filterAssigneeId: string;
  filterChannelId: string;
  keyword: string;
  /** Vazio = sem destino (a rotina não posta em canal). */
  destinationChannelId: string;
  taskTitle: string;
  taskDescription: string;
  /** Um critério por linha. */
  criteria: string;
  /** `agent:id` | `team:id`; é também o dono da rotina. */
  assignee: string;
  dailyLimit: string;
  followUp: FollowUpValue;
  channelDisplay: ChannelDisplay;
};

export const emptyRoutineForm = (): RoutineFormValues => ({
  name: '',
  kind: 'cron',
  repeat: 'daily',
  time: '09:00',
  dayOfWeek: 1,
  cron: '',
  events: [],
  appEvent: 'task.completed',
  appEventsRest: [],
  filterTeamId: '',
  filterAgentId: '',
  filterAssigneeId: '',
  filterChannelId: '',
  keyword: '',
  destinationChannelId: '',
  taskTitle: '',
  taskDescription: '',
  criteria: '',
  assignee: '',
  dailyLimit: String(DEFAULT_DAILY_LIMIT),
  followUp: { mode: 'live', interval: DEFAULT_FOLLOW_UP_INTERVAL },
  // rotina: oculta no canal até o autor escolher como mostrar
  channelDisplay: 'hidden',
});

export const parseCriteria = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

function parseTime(time: string): { hour: number; minute: number } | null {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

export type RoutineFormErrors = Partial<
  Record<
    | 'name'
    | 'time'
    | 'cron'
    | 'events'
    | 'keyword'
    | 'taskTitle'
    | 'taskDescription'
    | 'criteria'
    | 'assignee'
    | 'dailyLimit',
    'required' | 'long' | 'fields' | 'max' | 'range'
  >
>;

/** Espelha a validação do servidor para o erro aparecer no campo, antes de enviar. */
export function validateRoutineForm(v: RoutineFormValues): RoutineFormErrors {
  const e: RoutineFormErrors = {};
  const name = v.name.trim();
  if (!name) e.name = 'required';
  else if (name.length > MAX_NAME) e.name = 'long';
  const title = v.taskTitle.trim();
  if (!title) e.taskTitle = 'required';
  else if (title.length > MAX_TITLE) e.taskTitle = 'long';
  if (v.taskDescription.length > MAX_DESCRIPTION) e.taskDescription = 'long';
  const criteria = parseCriteria(v.criteria);
  if (criteria.length === 0) e.criteria = 'required';
  else if (criteria.length > MAX_CRITERIA) e.criteria = 'max';
  else if (criteria.some((c) => c.length > MAX_CRITERION)) e.criteria = 'long';
  if (!v.assignee) e.assignee = 'required';
  const limit = Number(v.dailyLimit);
  if (
    !v.dailyLimit.trim() ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_DAILY_LIMIT
  )
    e.dailyLimit = 'range';
  if (v.kind === 'cron') {
    if (v.repeat === 'custom') {
      if (v.cron.trim().split(/\s+/).filter(Boolean).length !== 5)
        e.cron = 'fields';
    } else if (!parseTime(v.time)) e.time = 'required';
  }
  if (v.kind === 'webhook') {
    if (v.events.length > MAX_EVENTS) e.events = 'max';
    else if (v.events.some((x) => x.length > MAX_EVENT)) e.events = 'long';
  }
  if (
    v.kind === 'app_event' &&
    filterFieldsFor(v.appEvent).includes('keyword') &&
    v.keyword.trim().length > MAX_KEYWORD
  )
    e.keyword = 'long';
  return e;
}

function eventFilterOf(v: RoutineFormValues): RoutineEventFilter | undefined {
  if (v.kind === 'webhook')
    return v.events.length > 0 ? { events: [...v.events] } : {};
  if (v.kind !== 'app_event') return undefined;
  const filter: RoutineEventFilter = {
    events: [v.appEvent, ...v.appEventsRest],
  };
  const fields = filterFieldsFor(v.appEvent);
  const pick = (field: FilterField, value: string) => {
    const text = value.trim();
    if (fields.includes(field) && text) filter[field] = text;
  };
  pick('teamId', v.filterTeamId);
  pick('agentId', v.filterAgentId);
  pick('assigneeId', v.filterAssigneeId);
  pick('channelId', v.filterChannelId);
  pick('keyword', v.keyword);
  return filter;
}

function cronOf(v: RoutineFormValues): string {
  if (v.repeat === 'custom') return v.cron.trim().split(/\s+/).join(' ');
  const t = parseTime(v.time) ?? { hour: 9, minute: 0 };
  if (v.repeat === 'weekly')
    return presetToCron({ kind: 'weekly', dayOfWeek: v.dayOfWeek, ...t });
  return presetToCron({ kind: v.repeat, ...t });
}

function parseRef(value: string): { kind: 'agent' | 'team'; id: string } {
  const i = value.indexOf(':');
  return {
    kind: value.slice(0, i) as 'agent' | 'team',
    id: value.slice(i + 1),
  };
}

const followUpFields = (f: FollowUpValue) => {
  const mode: FollowUpMode = f.mode === 'default' ? 'live' : f.mode;
  return {
    followUp: mode,
    ...(mode === 'checkups'
      ? { followUpInterval: f.interval as FollowUpInterval }
      : {}),
  };
};

/** Corpo comum de criação e edição (sem dono nem tipo de gatilho). */
function commonFields(v: RoutineFormValues): RoutinePatch {
  const description = v.taskDescription.trim();
  const filter = eventFilterOf(v);
  return {
    name: v.name.trim(),
    ...(v.kind === 'cron' ? { cronExpression: cronOf(v) } : {}),
    destinationChannelId: v.destinationChannelId || null,
    taskTitle: v.taskTitle.trim(),
    taskDescription: description,
    taskCriteria: parseCriteria(v.criteria),
    assignee: parseRef(v.assignee),
    ...followUpFields(v.followUp),
    channelDisplay: v.channelDisplay,
    dailyLimit: Number(v.dailyLimit),
    ...(filter ? { eventFilter: filter } : {}),
  };
}

/** `owner` é o próprio responsável: a rotina é de quem a executa (agente) ou do time dele. */
export function buildRoutineInput(
  v: RoutineFormValues,
  ownerKind?: 'agent' | 'team',
): RoutineInput {
  const common = commonFields(v);
  const assignee = parseRef(v.assignee);
  const { destinationChannelId, ...rest } = common;
  return {
    ...(rest as Omit<RoutineInput, 'owner' | 'scheduleKind'>),
    owner: { kind: ownerKind ?? assignee.kind, id: assignee.id },
    scheduleKind: v.kind,
    ...(destinationChannelId ? { destinationChannelId } : {}),
  };
}

/**
 * Patch de edição. `cronExpression` só vai quando a agenda mudou: o servidor recalcula `nextRunAt`
 * a cada envio dele, então reenviar a mesma agenda adiantaria ou atrasaria a próxima execução.
 */
export function buildRoutinePatch(
  v: RoutineFormValues,
  current?: RoutineDTO,
  baseline?: RoutineFormValues,
): RoutinePatch {
  const { cronExpression, ...rest } = commonFields(v);
  if (cronExpression === undefined) return rest;
  if (current || baseline) {
    const before = baseline ?? routineToForm(current as RoutineDTO);
    const same =
      before.repeat === v.repeat &&
      (v.repeat === 'custom'
        ? cronOf(before) === cronExpression
        : before.time === v.time &&
          (v.repeat !== 'weekly' || before.dayOfWeek === v.dayOfWeek));
    if (same) return rest;
  }
  return { ...rest, cronExpression };
}

const pad = (n: number) => String(n).padStart(2, '0');

export function routineToForm(r: RoutineDTO): RoutineFormValues {
  const base = emptyRoutineForm();
  const preset = r.cronExpression ? cronToPreset(r.cronExpression) : null;
  const filter = r.eventFilter ?? {};
  const events = filter.events ?? [];
  const known = APP_EVENT_KINDS.find((k) => events.includes(k));
  return {
    ...base,
    name: r.name,
    kind: r.scheduleKind,
    ...(r.scheduleKind === 'cron'
      ? preset
        ? {
            repeat: preset.kind,
            time: `${pad(preset.hour)}:${pad(preset.minute)}`,
            ...(preset.kind === 'weekly'
              ? { dayOfWeek: preset.dayOfWeek }
              : {}),
          }
        : { repeat: 'custom' as const, cron: r.cronExpression ?? '' }
      : {}),
    events: r.scheduleKind === 'webhook' ? [...(filter.events ?? [])] : [],
    appEvent: known ?? base.appEvent,
    appEventsRest:
      r.scheduleKind === 'app_event' && known
        ? events.filter((e) => e !== known)
        : [],
    filterTeamId: filter.teamId ?? '',
    filterAgentId: filter.agentId ?? '',
    filterAssigneeId: filter.assigneeId ?? '',
    filterChannelId: filter.channelId ?? '',
    keyword: filter.keyword ?? '',
    destinationChannelId: r.destinationChannelId ?? '',
    taskTitle: r.taskTitle,
    taskDescription: r.taskDescription,
    criteria: r.taskCriteria.join('\n'),
    assignee: `${r.assigneeKind}:${
      (r.assigneeKind === 'agent' ? r.assigneeAgentId : r.assigneeTeamId) ?? ''
    }`,
    dailyLimit: String(r.dailyLimit),
    followUp: { mode: r.followUp, interval: r.followUpInterval },
    channelDisplay: r.channelDisplay ?? 'hidden',
  };
}

/** Chave de i18n (`routineErr…`) de uma falha da API de rotinas; a mensagem inglesa do servidor não vai à tela. */
export function routineErrorKey(e: unknown): string {
  if (!(e instanceof ApiError)) return 'routineErrGeneric';
  if (e.status === 403) return 'routineErrForbidden';
  if (e.status === 404) return 'routineErrNotFound';
  if (e.status === 409) return 'routineErrRunExists';
  if (e.code === 'invalid_routine_kind') return 'routineErrKind';
  if (e.status === 400 || e.code === 'invalid_body') {
    const d = e.detail ?? '';
    if (/paused/i.test(d)) return 'routineErrPaused';
    if (/cron|schedule|occurrence|weekday/i.test(d)) return 'routineErrCron';
    if (/timezone/i.test(d)) return 'routineErrTimezone';
    if (/filter|keyword/i.test(d)) return 'routineErrFilter';
    if (/daily limit/i.test(d)) return 'routineErrLimit';
    if (/assignee|owner|destination/i.test(d)) return 'routineErrTarget';
    return 'routineErrInvalid';
  }
  return 'routineErrGeneric';
}

export const webhookUrl = (origin: string, routineId: string): string =>
  `${origin}/hooks/${routineId}`;

const localDay = (date: Date, timeZone: string): string => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
};

/** Disparos do dia local da rotina contra o teto diário (o servidor conta tudo menos os ignorados). */
export function runsToday(
  runs: RoutineRunDTO[],
  timeZone: string,
  now: Date = new Date(),
): number {
  const today = localDay(now, timeZone);
  return runs.filter(
    (r) =>
      r.status !== 'skipped' &&
      localDay(new Date(r.scheduledFor), timeZone) === today,
  ).length;
}
