import { useEffect, useId, useRef, useState } from 'react';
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
  type Repeat,
  type RoutineFormErrors,
  type RoutineFormValues,
  routineErrorKey,
  routineToForm,
  validateRoutineForm,
} from '../routines/model';
import { weekdayName } from '../routines/summary';
import { Button } from '../ui/Button';
import { FollowUpPicker } from './FollowUpPicker';

export type RoutineFormPeople = {
  agents: ChannelAgent[];
  teams: { id: string; name: string }[];
  people: { id: string; name: string }[];
  channels: { id: string; name: string }[];
};

/** Grupo de opções excludentes (rádios nativos no estilo `.ay-radio`, como o acompanhamento). */
function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const name = useId();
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

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateRoutineForm(values);
    setErrors(found);
    setServerError(null);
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

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecTrigger')}</legend>
        {editing ? (
          <p className="ay-panel-hint">
            {t('routineTriggerFixed', { kind: t(`routineTrigger_${v.kind}`) })}
          </p>
        ) : (
          <Seg
            label={t('routineTriggerLabel')}
            value={v.kind}
            onChange={(kind) => set('kind', kind)}
            options={(['cron', 'webhook', 'app_event'] as const).map((k) => ({
              id: k,
              label: t(`routineTrigger_${k}`),
            }))}
          />
        )}

        {v.kind === 'cron' && (
          <>
            <Seg<Repeat>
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
                    <span className="ay-panel-hint">
                      {t('routineCronHint')}
                    </span>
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
                <ul
                  className="ay-rt-chips"
                  aria-label={t('routineEventFilter')}
                >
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
                        ✕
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
              <span aria-hidden="true">⚠</span> {t('routineHookUntrusted')}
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
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecDestination')}</legend>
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
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecTemplate')}</legend>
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
      </fieldset>

      <fieldset className="ay-rt-sec">
        <legend>{t('routineSecLimits')}</legend>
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
