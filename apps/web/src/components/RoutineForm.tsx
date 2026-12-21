import { AlarmClock, Ban, Link, TriangleAlert, X, Zap } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import type { RoutineDTO } from '../chat/types';
import {
  APP_EVENT_KINDS,
  type AppEventKind,
  emptyRoutineForm,
  filterFieldsFor,
  MAX_CRITERIA,
  MAX_DAILY_LIMIT,
  MAX_DESCRIPTION,
  MAX_EVENT,
  MAX_KEYWORD,
  MAX_TITLE,
  parseCriteria,
  type Repeat,
  type RoutineFormErrors,
  type RoutineFormValues,
  routineErrorKey,
  routineToForm,
  validateRoutineForm,
} from '../routines/model';
import { weekdayName } from '../routines/summary';
import { Button } from '../ui/Button';
import { ChannelDisplayPicker } from './ChannelDisplayPicker';
import { FollowUpPicker } from './FollowUpPicker';
import { Wizard } from './Wizard';

export type RoutineFormPeople = {
  agents: ChannelAgent[];
  teams: { id: string; name: string }[];
  people: { id: string; name: string }[];
  channels: { id: string; name: string }[];
};

type SegOption<T extends string> = {
  id: T;
  label: string;
  hint?: string;
  icon?: ReactNode;
};

/**
 * Grupo de opções excludentes (rádios nativos). No estilo `.ay-radio` (como o acompanhamento) ou,
 * no assistente, como cartões grandes (`cards`) com ícone e frase de ajuda.
 */
function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  cards = false,
}: {
  label: string;
  value: T;
  options: SegOption<T>[];
  onChange: (v: T) => void;
  cards?: boolean;
}) {
  const name = useId();
  if (cards)
    return (
      <div
        className={`ay-rt-cards${options.some((o) => o.hint) ? '' : ' compact'}`}
        role="radiogroup"
        aria-label={label}
      >
        {options.map((o, i) => (
          <label
            key={o.id}
            className={`ay-rt-card${value === o.id ? ' on' : ''}`}
          >
            <input
              type="radio"
              name={name}
              checked={value === o.id}
              aria-label={o.label}
              {...(o.hint ? { 'aria-describedby': `${name}-h${i}` } : {})}
              onChange={() => onChange(o.id)}
            />
            {o.icon && (
              <span className="ay-rt-card-ico" aria-hidden="true">
                {o.icon}
              </span>
            )}
            <span className="ay-rt-card-title">{o.label}</span>
            {o.hint && (
              <span id={`${name}-h${i}`} className="ay-rt-card-hint">
                {o.hint}
              </span>
            )}
          </label>
        ))}
      </div>
    );
  return (
    <div className="ay-followup-modes" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.id} className={`ay-radio${value === o.id ? ' on' : ''}`}>
          <input
            type="radio"
            name={name}
            checked={value === o.id}
            onChange={() => onChange(o.id)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

const TRIGGER_ICON = {
  cron: <AlarmClock size={20} aria-hidden="true" />,
  webhook: <Link size={20} aria-hidden="true" />,
  app_event: <Zap size={20} aria-hidden="true" />,
};

const STEPS = 4;
/** Campos validados em cada etapa do assistente (a revisão não tem campos). */
const STEP_FIELDS: (keyof RoutineFormErrors)[][] = [
  ['name', 'time', 'cron', 'events', 'keyword'],
  [],
  ['taskTitle', 'taskDescription', 'criteria', 'assignee', 'dailyLimit'],
  [],
];

const errKey = (
  field: keyof RoutineFormErrors,
  code: NonNullable<RoutineFormErrors[keyof RoutineFormErrors]>,
) => {
  if (field === 'cron') return 'routineErrCronFields';
  if (field === 'dailyLimit') return 'routineErrLimitRange';
  if (field === 'events' && code === 'max') return 'routineErrEventsMax';
  if (field === 'criteria' && code === 'max') return 'routineErrCriteriaMax';
  return code === 'long' ? 'routineErrTooLong' : 'routineErrRequired';
};

/**
 * Formulário de rotina (wireframe 10): 1 Gatilho · 2 Destino · 3 Modelo de tarefa · 4 Limites e acompanhamento.
 * Criar (modal) escolhe o gatilho; editar (painel) mantém o gatilho e o dono — o servidor não os altera.
 * O dono da rotina é o próprio responsável pela tarefa.
 */
export function RoutineForm({
  routine,
  people,
  onSubmit,
  onClose,
  inModal = false,
  orgTimezone,
}: {
  routine?: RoutineDTO | undefined;
  people: RoutineFormPeople;
  /** `baseline`: a versão da rotina que o formulário carregou (não a mais recente do cache). */
  onSubmit: (
    values: RoutineFormValues,
    baseline?: RoutineFormValues,
  ) => Promise<unknown>;
  onClose: () => void;
  inModal?: boolean;
  /** Fuso da organização (rotina nova nasce com ele); a edição mostra o da própria rotina. */
  orgTimezone?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const editing = !!routine;
  /** Criar no modal é um assistente de etapas; editar (painel) segue como formulário. */
  const wizard = inModal && !editing;
  const [step, setStep] = useState(0);
  const [stepBlocked, setStepBlocked] = useState(false);
  const stepRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  const [v, setV] = useState<RoutineFormValues>(() =>
    routine ? routineToForm(routine) : emptyRoutineForm(),
  );
  // Só informa a ajuda do webhook (cabeçalhos a configurar); não é enviado nem gravado.
  const [hookFormat, setHookFormat] = useState<'github' | 'generic'>('github');
  // Última versão da rotina que o formulário refletiu: edição em andamento nunca é sobrescrita
  // por um refetch em tempo real; sem edição pendente, o formulário acompanha a rotina.
  const baseline = useRef(
    routine ? JSON.stringify(routineToForm(routine)) : '',
  );
  const current = useRef(v);
  current.current = v;
  const updatedAt = routine?.updatedAt;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage só a uma nova versão da rotina
  useEffect(() => {
    if (!routine) return;
    const next = routineToForm(routine);
    const dirty = JSON.stringify(current.current) !== baseline.current;
    if (dirty) return;
    baseline.current = JSON.stringify(next);
    setV(next);
  }, [updatedAt]);
  const [eventDraft, setEventDraft] = useState('');
  const [errors, setErrors] = useState<RoutineFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const uid = useId();
  const set = <K extends keyof RoutineFormValues>(
    key: K,
    value: RoutineFormValues[K],
  ) => setV((prev) => ({ ...prev, [key]: value }));

  // agentes carregam depois da abertura: o responsável padrão acompanha a lista
  const firstAgent = people.agents[0];
  const assignee =
    v.assignee ||
    (firstAgent
      ? `agent:${firstAgent.id}`
      : people.teams[0]
        ? `team:${people.teams[0].id}`
        : '');
  const values = { ...v, assignee };
  const fields = v.kind === 'app_event' ? filterFieldsFor(v.appEvent) : [];

  const goTo = (n: number) => {
    setErrors({});
    setStepBlocked(false);
    setServerError(null);
    setStep(n);
  };
  // ao trocar de etapa: rola ao topo e leva o foco ao primeiro campo da nova etapa
  // biome-ignore lint/correctness/useExhaustiveDependencies: reage só à troca de etapa
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    scrollRef.current?.scrollTo({ top: 0 });
    stepRef.current
      ?.querySelector<HTMLElement>(
        'input[type=radio]:checked, input:not([type=radio]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled])',
      )
      ?.focus();
  }, [step]);
  /** "Continuar" só avança com a etapa válida; os erros aparecem nos campos da etapa. */
  const next = () => {
    const found = validateRoutineForm(values);
    const mine: RoutineFormErrors = {};
    for (const f of STEP_FIELDS[step] ?? []) {
      const code = found[f];
      if (code) mine[f] = code;
    }
    if (Object.keys(mine).length > 0) {
      setErrors(mine);
      setStepBlocked(true);
      return;
    }
    goTo(Math.min(step + 1, STEPS - 1));
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (wizard && step < STEPS - 1) {
      next();
      return;
    }
    const found = validateRoutineForm(values);
    setErrors(found);
    setServerError(null);
    if (wizard && Object.keys(found).length > 0) {
      const at = STEP_FIELDS.findIndex((fs) => fs.some((f) => found[f]));
      if (at >= 0) {
        setStep(at);
        setStepBlocked(true);
      }
      return;
    }
    if (Object.keys(found).length > 0 || !assignee) return;
    setBusy(true);
    try {
      await onSubmit(
        values,
        baseline.current ? JSON.parse(baseline.current) : undefined,
      );
      baseline.current = JSON.stringify(v);
    } catch (err) {
      setServerError(routineErrorKey(err));
    } finally {
      setBusy(false);
    }
  };
  const addEvent = () => {
    const name = eventDraft.trim();
    if (!name) return;
    if (!v.events.includes(name)) set('events', [...v.events, name]);
    setEventDraft('');
  };
  const fieldError = (field: keyof RoutineFormErrors) => {
    const code = errors[field];
    return code ? (
      <small id={`${uid}-${field}-err`} className="ay-error" role="alert">
        {t(errKey(field, code))}
      </small>
    ) : null;
  };
  /** Liga o campo ao erro (quando há) e à dica (quando existe). */
  const describe = (field: keyof RoutineFormErrors, hintId?: string) => {
    const ids = [
      errors[field] ? `${uid}-${field}-err` : '',
      hintId ? `${uid}-${hintId}` : '',
    ].filter(Boolean);
    return ids.length > 0 ? { 'aria-describedby': ids.join(' ') } : {};
  };
  const dayOptions = [1, 2, 3, 4, 5, 6, 0].map((d) => ({
    id: d,
    label: weekdayName(d, i18n.language),
  }));

  const nameField = (
    <>
      <label>
        {t('routineName')}
        <input
          className="ay-field"
          // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
          autoFocus={inModal}
          value={v.name}
          placeholder={t('routineNamePlaceholder')}
          aria-invalid={!!errors.name}
          {...describe('name')}
          onChange={(e) => set('name', e.target.value)}
        />
      </label>
      {fieldError('name')}
    </>
  );
  const triggerInner = (
    <>
      {editing ? (
        <p className="ay-panel-hint">
          {t('routineTriggerFixed', { kind: t(`routineTrigger_${v.kind}`) })}
        </p>
      ) : (
        <Seg
          cards={wizard}
          label={t('routineTriggerLabel')}
          value={v.kind}
          onChange={(kind) => set('kind', kind)}
          options={(['cron', 'webhook', 'app_event'] as const).map((k) => ({
            id: k,
            label: t(`routineTrigger_${k}`),
            hint: t(`routineWizTrigHint_${k}`),
            icon: TRIGGER_ICON[k],
          }))}
        />
      )}

      {v.kind === 'cron' && (
        <>
          <Seg<Repeat>
            cards={wizard}
            label={t('routineRepeatLabel')}
            value={v.repeat}
            onChange={(r) => set('repeat', r)}
            options={(['daily', 'weekdays', 'weekly', 'custom'] as const).map(
              (r) => ({ id: r, label: t(`routineRepeat_${r}`) }),
            )}
          />
          {v.repeat === 'custom' ? (
            <>
              <label>
                <span>
                  {t('routineCron')}{' '}
                  <span className="ay-panel-hint">{t('routineCronHint')}</span>
                </span>
                <input
                  className="ay-field ay-mono"
                  value={v.cron}
                  placeholder="0 9 * * 1-5"
                  aria-invalid={!!errors.cron}
                  {...describe('cron', 'cron')}
                  onChange={(e) => set('cron', e.target.value)}
                />
              </label>
              <small id={`${uid}-cron`} className="ay-panel-hint">
                {t('routineCronHelp')}
              </small>
              {fieldError('cron')}
            </>
          ) : (
            <div className="ay-two">
              {v.repeat === 'weekly' && (
                <label>
                  {t('routineWeekday')}
                  <select
                    className="ay-field"
                    value={String(v.dayOfWeek)}
                    onChange={(e) => set('dayOfWeek', Number(e.target.value))}
                  >
                    {dayOptions.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                {t('routineTime')}
                <input
                  className="ay-field"
                  type="time"
                  value={v.time}
                  aria-invalid={!!errors.time}
                  {...describe('time', 'tz')}
                  onChange={(e) => set('time', e.target.value)}
                />
              </label>
            </div>
          )}
          {errors.time && fieldError('time')}
          <small id={`${uid}-tz`} className="ay-panel-hint">
            {routine
              ? t('routineTimezoneIs', { tz: routine.timezone })
              : orgTimezone
                ? t('routineTimezoneOrg', { tz: orgTimezone })
                : t('routineTimezoneFromSettings')}
          </small>
          <p className="ay-banner info" role="note">
            <span aria-hidden="true">ℹ</span> {t('routineMissedNote')}
          </p>
        </>
      )}

      {v.kind === 'webhook' && (
        <>
          {routine ? (
            <small className="ay-panel-hint">
              {t('routineHookSecretInDetail')}
            </small>
          ) : (
            <small className="ay-panel-hint">
              {t('routineHookUrlAfterSave')}
            </small>
          )}
          <Seg
            label={t('routineHookFormat')}
            value={hookFormat}
            onChange={setHookFormat}
            options={(['github', 'generic'] as const).map((f) => ({
              id: f,
              label: t(`routineHookFormat_${f}`),
            }))}
          />
          <small className="ay-panel-hint">
            {t(`routineHookFormatHelp_${hookFormat}`)}
          </small>
          <div className="ay-rt-chipsbox">
            <span className="ay-panel-hint">
              {t('routineEventFilter')} {t('routineEventFilterHint')}
            </span>
            {v.events.length > 0 && (
              <ul className="ay-rt-chips" aria-label={t('routineEventFilter')}>
                {v.events.map((name) => (
                  <li key={name} className="ay-rt-chip">
                    <span className="ay-mono">{name}</span>
                    <button
                      type="button"
                      aria-label={t('routineEventRemove', { name })}
                      onClick={() =>
                        set(
                          'events',
                          v.events.filter((x) => x !== name),
                        )
                      }
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="ay-rt-addrow">
              <input
                className="ay-field ay-mono"
                aria-label={t('routineEventNew')}
                aria-invalid={!!errors.events}
                {...describe('events')}
                placeholder="pull_request.opened"
                maxLength={MAX_EVENT + 20}
                value={eventDraft}
                onChange={(e) => setEventDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addEvent();
                  }
                }}
              />
              <Button
                size="sm"
                onClick={addEvent}
                disabled={!eventDraft.trim()}
              >
                {t('routineEventAdd')}
              </Button>
            </div>
            {fieldError('events')}
          </div>
          <p className="ay-banner warn" role="note">
            <TriangleAlert size={14} aria-hidden="true" />{' '}
            {t('routineHookUntrusted')}
          </p>
        </>
      )}

      {v.kind === 'app_event' && (
        <>
          <label>
            {t('routineAppEvent')}
            <select
              className="ay-field"
              value={v.appEvent}
              onChange={(e) =>
                setV((prev) => ({
                  ...prev,
                  appEvent: e.target.value as AppEventKind,
                  appEventsRest: [],
                }))
              }
            >
              <optgroup label={t('routineEvGroupTasks')}>
                {APP_EVENT_KINDS.filter((k) => k.startsWith('task.')).map(
                  (k) => (
                    <option key={k} value={k}>
                      {t(`routineAppEvent_${k}`)}
                    </option>
                  ),
                )}
              </optgroup>
              <optgroup label={t('routineEvGroupChat')}>
                <option value="message.created">
                  {t('routineAppEvent_message.created')}
                </option>
              </optgroup>
              <optgroup label={t('routineEvGroupTeams')}>
                <option value="agent.added_to_team">
                  {t('routineAppEvent_agent.added_to_team')}
                </option>
              </optgroup>
              <optgroup label={t('whatsappNav')}>
                <option value="whatsapp.message.received">
                  {t('routineAppEvent_whatsapp.message.received')}
                </option>
              </optgroup>
            </select>
          </label>
          {v.appEventsRest.length > 0 && (
            <small className="ay-panel-hint">
              {t('routineEventsKept', {
                events: v.appEventsRest
                  .map((e) => t(`routineAppEvent_${e}`, { defaultValue: e }))
                  .join(', '),
              })}
            </small>
          )}
          <div className="ay-two">
            {fields.includes('teamId') && (
              <label>
                <span>
                  {t('routineFilterTeam')}{' '}
                  <span className="ay-panel-hint">
                    {t('routineFilterHint')}
                  </span>
                </span>
                <select
                  className="ay-field"
                  value={v.filterTeamId}
                  onChange={(e) => set('filterTeamId', e.target.value)}
                >
                  <option value="">{t('routineFilterAnyTeam')}</option>
                  {people.teams.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {fields.includes('agentId') && (
              <label>
                <span>
                  {t('routineFilterAgent')}{' '}
                  <span className="ay-panel-hint">
                    {t('routineFilterHint')}
                  </span>
                </span>
                <select
                  className="ay-field"
                  value={v.filterAgentId}
                  onChange={(e) => set('filterAgentId', e.target.value)}
                >
                  <option value="">{t('routineFilterAnyAgent')}</option>
                  {people.agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      @{a.handle} · {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {fields.includes('assigneeId') && (
              <label>
                <span>
                  {t('routineFilterAssignee')}{' '}
                  <span className="ay-panel-hint">
                    {t('routineFilterHint')}
                  </span>
                </span>
                <select
                  className="ay-field"
                  value={v.filterAssigneeId}
                  onChange={(e) => set('filterAssigneeId', e.target.value)}
                >
                  <option value="">{t('routineFilterAnyAssignee')}</option>
                  <optgroup label={t('tasksGroupAgents')}>
                    {people.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        @{a.handle} · {a.name}
                      </option>
                    ))}
                  </optgroup>
                  {people.teams.length > 0 && (
                    <optgroup label={t('tasksGroupTeams')}>
                      {people.teams.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {people.people.length > 0 && (
                    <optgroup label={t('tasksGroupPeople')}>
                      {people.people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </label>
            )}
            {fields.includes('channelId') && (
              <label>
                <span>
                  {t('routineFilterChannel')}{' '}
                  <span className="ay-panel-hint">
                    {t('routineFilterHint')}
                  </span>
                </span>
                <select
                  className="ay-field"
                  value={v.filterChannelId}
                  onChange={(e) => set('filterChannelId', e.target.value)}
                >
                  <option value="">{t('routineFilterAnyChannel')}</option>
                  {people.channels.map((c) => (
                    <option key={c.id} value={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {fields.includes('keyword') && (
              <label>
                <span>
                  {t('routineFilterKeyword')}{' '}
                  <span className="ay-panel-hint">
                    {t('routineFilterOptional')}
                  </span>
                </span>
                <input
                  className="ay-field"
                  value={v.keyword}
                  maxLength={MAX_KEYWORD + 50}
                  aria-invalid={!!errors.keyword}
                  {...describe('keyword')}
                  onChange={(e) => set('keyword', e.target.value)}
                />
              </label>
            )}
          </div>
          {fieldError('keyword')}
          {v.appEvent === 'message.created' && (
            <small className="ay-panel-hint">
              {t('routineMessageSelfNote')}
            </small>
          )}
          <p className="ay-banner info" role="note">
            <span aria-hidden="true">ℹ</span> {t('routineLoopNote')}
          </p>
        </>
      )}
    </>
  );
  const destInner = (
    <>
      {wizard ? (
        <Seg
          cards
          label={t('routineDestination')}
          value={v.destinationChannelId}
          onChange={(id) => set('destinationChannelId', id)}
          options={[
            {
              id: '',
              label: t('routineDestinationNone'),
              icon: <Ban size={20} aria-hidden="true" />,
            },
            ...people.channels.map((c) => ({
              id: c.id,
              label: `#${c.name}`,
            })),
          ]}
        />
      ) : (
        <label>
          {t('routineDestination')}
          <select
            className="ay-field"
            value={v.destinationChannelId}
            onChange={(e) => set('destinationChannelId', e.target.value)}
          >
            <option value="">{t('routineDestinationNone')}</option>
            {people.channels.map((c) => (
              <option key={c.id} value={c.id}>
                #{c.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
  const templateInner = (
    <>
      <label>
        {t('routineTaskTitle')}
        <input
          className="ay-field"
          value={v.taskTitle}
          maxLength={MAX_TITLE + 50}
          aria-invalid={!!errors.taskTitle}
          {...describe('taskTitle')}
          onChange={(e) => set('taskTitle', e.target.value)}
        />
      </label>
      {fieldError('taskTitle')}
      <label>
        {t('routineTaskDescription')}
        <textarea
          className="ay-field"
          rows={3}
          maxLength={MAX_DESCRIPTION + 100}
          value={v.taskDescription}
          aria-invalid={!!errors.taskDescription}
          {...describe('taskDescription')}
          onChange={(e) => set('taskDescription', e.target.value)}
        />
      </label>
      {fieldError('taskDescription')}
      <label>
        <span>
          {t('routineCriteria')}{' '}
          <span className="ay-panel-hint">
            {t('routineCriteriaHint', { max: MAX_CRITERIA })}
          </span>
        </span>
        <textarea
          className="ay-field"
          rows={3}
          value={v.criteria}
          aria-invalid={!!errors.criteria}
          {...describe('criteria')}
          onChange={(e) => set('criteria', e.target.value)}
        />
      </label>
      {fieldError('criteria')}
      <label>
        {t('routineAssignee')}
        <select
          className="ay-field"
          value={assignee}
          aria-invalid={!!errors.assignee}
          {...describe('assignee', 'assignee')}
          onChange={(e) => set('assignee', e.target.value)}
        >
          {people.agents.length > 0 && (
            <optgroup label={t('tasksGroupAgents')}>
              {people.agents.map((a) => (
                <option key={a.id} value={`agent:${a.id}`}>
                  @{a.handle} · {a.name}
                </option>
              ))}
            </optgroup>
          )}
          {people.teams.length > 0 && (
            <optgroup label={t('tasksGroupTeams')}>
              {people.teams.map((x) => (
                <option key={x.id} value={`team:${x.id}`}>
                  {x.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <small id={`${uid}-assignee`} className="ay-panel-hint">
        {t('routineAssigneeHint')}
      </small>
      {fieldError('assignee')}
    </>
  );
  const limitsInner = (
    <>
      <label>
        {t('routineDailyLimit')}
        <input
          className="ay-field ay-rt-num"
          type="number"
          min={1}
          max={MAX_DAILY_LIMIT}
          value={v.dailyLimit}
          aria-invalid={!!errors.dailyLimit}
          {...describe('dailyLimit', 'cap')}
          onChange={(e) => set('dailyLimit', e.target.value)}
        />
      </label>
      <small id={`${uid}-cap`} className="ay-panel-hint">
        {t('routineDailyLimitHint', { max: MAX_DAILY_LIMIT })}
      </small>
      {fieldError('dailyLimit')}
      <div>
        <span className="ay-rt-lbl">{t('routineFollowUp')}</span>
        <FollowUpPicker
          label={t('routineFollowUp')}
          value={v.followUp}
          onChange={(followUp) => set('followUp', followUp)}
        />
      </div>
      <div>
        <span className="ay-rt-lbl">{t('channelDisplayLabel')}</span>
        <ChannelDisplayPicker
          label={t('channelDisplayLabel')}
          value={v.channelDisplay}
          onChange={(channelDisplay) => set('channelDisplay', channelDisplay)}
        />
      </div>
    </>
  );
  if (wizard) {
    const last = step === STEPS - 1;
    const channel = people.channels.find(
      (c) => c.id === v.destinationChannelId,
    );
    const assigneeName = (() => {
      const [kind, id] = assignee.split(':');
      if (kind === 'team')
        return people.teams.find((x) => x.id === id)?.name ?? assignee;
      const a = people.agents.find((x) => x.id === id);
      return a ? `@${a.handle} · ${a.name}` : assignee;
    })();
    const filterBits: string[] = [];
    if (v.kind === 'app_event') {
      const add = (label: string, text: string | undefined) => {
        if (text) filterBits.push(`${t(label)}: ${text}`);
      };
      if (fields.includes('teamId'))
        add(
          'routineFilterTeam',
          people.teams.find((x) => x.id === v.filterTeamId)?.name,
        );
      if (fields.includes('agentId'))
        add(
          'routineFilterAgent',
          people.agents.find((a) => a.id === v.filterAgentId)?.name,
        );
      if (fields.includes('assigneeId'))
        add(
          'routineFilterAssignee',
          [...people.agents, ...people.teams, ...people.people].find(
            (x) => x.id === v.filterAssigneeId,
          )?.name,
        );
      if (fields.includes('channelId')) {
        const c = people.channels.find((x) => x.id === v.filterChannelId);
        add('routineFilterChannel', c ? `#${c.name}` : undefined);
      }
      if (fields.includes('keyword'))
        add('routineFilterKeyword', v.keyword.trim());
    }
    const triggerText =
      v.kind === 'cron'
        ? v.repeat === 'custom'
          ? `${t('routineRepeat_custom')} · ${v.cron.trim()}`
          : `${t(`routineRepeat_${v.repeat}`)}${
              v.repeat === 'weekly'
                ? ` · ${weekdayName(v.dayOfWeek, i18n.language)}`
                : ''
            } · ${v.time}`
        : v.kind === 'webhook'
          ? v.events.length > 0
            ? v.events.join(', ')
            : t('routineSummaryHookAny')
          : [t(`routineAppEvent_${v.appEvent}`), ...filterBits].join(' · ');
    const criteria = parseCriteria(v.criteria);
    const followText =
      v.followUp.mode === 'checkups'
        ? `${t('followUp_checkups')} · ${t('followUpEvery')} ${v.followUp.interval} min`
        : t(`followUp_${v.followUp.mode}`);
    const rows: {
      key: string;
      label: string;
      goto: number;
      body: React.ReactNode;
    }[] = [
      {
        key: 'trigger',
        label: t('routineWizRev_trigger'),
        goto: 0,
        body: (
          <>
            <b>{t(`routineTrigger_${v.kind}`)}</b>
            <span>{triggerText}</span>
            {v.kind === 'cron' && (
              <small className="ay-panel-hint">
                {orgTimezone
                  ? t('routineTimezoneOrg', { tz: orgTimezone })
                  : t('routineTimezoneFromSettings')}
              </small>
            )}
            {v.kind === 'webhook' && (
              <small className="ay-panel-hint">
                {t('routineHookUrlAfterSave')}
              </small>
            )}
          </>
        ),
      },
      {
        key: 'dest',
        label: t('routineWizRev_dest'),
        goto: 1,
        body: (
          <b>{channel ? `#${channel.name}` : t('routineDestinationNone')}</b>
        ),
      },
      {
        key: 'task',
        label: t('routineWizRev_task'),
        goto: 2,
        body: (
          <>
            <b>{v.taskTitle.trim()}</b>
            {v.taskDescription.trim() && (
              <span>{v.taskDescription.trim()}</span>
            )}
            <ul className="ay-rt-rev-list" aria-label={t('routineCriteria')}>
              {criteria.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <small className="ay-panel-hint">
              {t('routineAssignee')}: {assigneeName}
            </small>
          </>
        ),
      },
      {
        key: 'limits',
        label: t('routineWizRev_limits'),
        goto: 2,
        body: (
          <>
            <b>{t('routineWizDailyN', { n: v.dailyLimit })}</b>
            <span>
              {t('routineFollowUp')}: {followText}
            </span>
          </>
        ),
      },
    ];
    const bodyOf = (n: number) => {
      if (n === 0)
        return (
          <>
            {nameField}
            <div className="ay-rt-stepbody">{triggerInner}</div>
          </>
        );
      if (n === 1) return <div className="ay-rt-stepbody">{destInner}</div>;
      if (n === 2)
        return (
          <div className="ay-rt-stepbody">
            {templateInner}
            <h4 className="ay-rt-subhead">{t('routineWizLimitsHead')}</h4>
            {limitsInner}
          </div>
        );
      return (
        <>
          <div className="ay-rt-rev-name">
            <span className="ay-panel-hint">{t('routineName')}</span>
            <b>{v.name.trim()}</b>
            <Button size="sm" onClick={() => goTo(0)}>
              {t('routineEdit')}
              <span className="sr-only"> {t('routineName')}</span>
            </Button>
          </div>
          <dl className="ay-rt-rev">
            {rows.map((r) => (
              <div key={r.key} className="ay-rt-rev-row">
                <dt>{r.label}</dt>
                <dd>{r.body}</dd>
                <Button size="sm" onClick={() => goTo(r.goto)}>
                  {t('routineEdit')}
                  <span className="sr-only"> {r.label}</span>
                </Button>
              </div>
            ))}
          </dl>
          {serverError && (
            <p className="ay-error" role="alert">
              {t(serverError)}
            </p>
          )}
        </>
      );
    };
    const wizSteps = ([0, 1, 2, 3] as const).map((i) => ({
      name: t(`routineWizStepName_${i}`),
      title: t(`routineWizTitle_${i}`),
      help: t(`routineWizHelp_${i}`),
    }));
    return (
      <Wizard
        label={t('routineNewTitle')}
        steps={wizSteps}
        step={step}
        countText={`${t('routineWizStepOf', { n: step + 1, total: STEPS })} · ${t(`routineWizStepName_${step}`)}`}
        progressLabel={t('routineWizProgress')}
        gotoLabel={(name) => t('routineWizGoto', { name })}
        onGoto={goTo}
        onSubmit={submit}
        stepRef={stepRef}
        scrollRef={scrollRef}
        blockedText={stepBlocked ? t('routineWizFixErrors') : null}
        busy={busy}
        last={last}
        labels={{
          cancel: t('cancel'),
          back: t('routineWizBack'),
          next: t('routineWizNext'),
          submit: t(
            v.kind === 'webhook' ? 'routineCreateHook' : 'routineCreate',
          ),
        }}
        onCancel={onClose}
        onBack={() => goTo(step - 1)}
        onNext={next}
      >
        {bodyOf(step)}
      </Wizard>
    );
  }
  return (
    <form
      className={
        inModal
          ? 'ay-taskform ay-modal-form ay-rt-form'
          : 'ay-taskform ay-rt-form'
      }
      aria-label={t(editing ? 'routineEditTitle' : 'routineNewTitle')}
      onSubmit={submit}
      noValidate
    >
      {nameField}
      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecTrigger')}</legend>
        {triggerInner}
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecDestination')}</legend>
        {destInner}
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecTemplate')}</legend>
        {templateInner}
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecLimits')}</legend>
        {limitsInner}
      </fieldset>

      {serverError && (
        <p className="ay-error" role="alert">
          {t(serverError)}
        </p>
      )}
      <div className="ay-taskform-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={busy}>
          {t(
            editing
              ? 'routineSave'
              : v.kind === 'webhook'
                ? 'routineCreateHook'
                : 'routineCreate',
          )}
        </Button>
      </div>
    </form>
  );
}
