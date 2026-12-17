import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApiError,
  type ChannelAgent,
  type TaskInput,
  type TaskPatch,
} from '../chat/api';
import type { ChannelDisplay } from '../chat/types';
import {
  DEFAULT_REMINDER_MINUTES,
  joinDue,
  REMINDER_OPTIONS,
  reminderParts,
  splitDue,
} from '../tasks/due';
import {
  assigneeValue,
  MAX_CRITERIA,
  parseAssignee,
  type TaskFormErrors,
  taskErrorKey,
  validateTaskForm,
} from '../tasks/model';
import { Button } from '../ui/Button';
import { ChannelDisplayPicker } from './ChannelDisplayPicker';
import { FollowUpPicker, type FollowUpValue } from './FollowUpPicker';
import { ReviewRows } from './ReviewRows';
import { Wizard, type WizardStep } from './Wizard';

export type TaskFormInitial = {
  title?: string;
  description?: string;
  sourceMessageId?: string;
  /** Edição (§7): critérios com id preservado. */
  criteria?: { id?: string; text: string }[];
  /** Pré-seleção de "Atribuir a" (`kind:id`). */
  assignee?: string;
  /** Edição: prazo salvo (ISO) e antecedência do lembrete. */
  dueAt?: string | null;
  reminderOffsetMinutes?: number;
};

export type TaskFormPeople = {
  agents: ChannelAgent[];
  teams: { id: string; name: string }[];
  people: { id: string; name: string }[];
  /** Meu id de membro: rotula "(eu)". */
  selfId?: string | undefined;
};

/**
 * "Nova tarefa" / "Transformar em tarefa" (R2) e "Editar" (§7): título, descrição, **Atribuir a**
 * (agente, time ou pessoa), verificador, 1–20 critérios e subtarefas. No modo edição não há
 * responsável/verificador/subtarefas e o envio é um PATCH (`onSubmitEdit`).
 */
export function TaskForm({
  originChannelId,
  agents,
  teams = [],
  people = [],
  selfId,
  initial,
  onSubmit,
  onSubmitEdit,
  onClose,
  inModal = false,
}: {
  /** Canal de onde a tarefa nasceu (informativo; a tarefa não pertence ao canal). */
  originChannelId?: string | undefined;
  agents: ChannelAgent[];
  teams?: TaskFormPeople['teams'];
  people?: TaskFormPeople['people'];
  selfId?: TaskFormPeople['selfId'];
  initial?: TaskFormInitial;
  onSubmit?: (input: TaskInput) => Promise<unknown>;
  onSubmitEdit?: (patch: TaskPatch) => Promise<unknown>;
  onClose: () => void;
  /** Dentro do `Modal`: o título é do modal e os campos usam o layout dele (README §5). */
  inModal?: boolean;
}) {
  const editing = !!onSubmitEdit;
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [criteria, setCriteria] = useState<{ id?: string; text: string }[]>(
    initial?.criteria?.length ? initial.criteria : [{ text: '' }],
  );
  const [assigneePick, setAssignee] = useState(initial?.assignee ?? '');
  // agentes podem carregar depois da abertura: o padrão acompanha a lista
  const firstAgent = agents[0];
  const firstTeam = teams[0];
  const firstPerson = people[0];
  const assignee =
    assigneePick ||
    (firstAgent
      ? assigneeValue({ kind: 'agent', id: firstAgent.id })
      : firstTeam
        ? assigneeValue({ kind: 'team', id: firstTeam.id })
        : firstPerson
          ? assigneeValue({ kind: 'member', id: firstPerson.id })
          : '');
  const [verifier, setVerifier] = useState('');
  // '' = mesmo responsável da tarefa
  const [subtasks, setSubtasks] = useState<
    { title: string; assignee: string }[]
  >([]);
  // 'default' = o acompanhamento padrão do responsável (não manda nada ao servidor)
  const [followUp, setFollowUp] = useState<FollowUpValue>({
    mode: 'default',
    interval: 15,
  });
  // manual começa oculta no canal; só aparece se o autor escolher
  const [channelDisplay, setChannelDisplay] =
    useState<ChannelDisplay>('hidden');
  const initialDue = splitDue(initial?.dueAt);
  const [dueDate, setDueDate] = useState(initialDue.date);
  const [dueTime, setDueTime] = useState(initialDue.time);
  const [reminder, setReminder] = useState(
    initial?.reminderOffsetMinutes ?? DEFAULT_REMINDER_MINUTES,
  );
  const [errors, setErrors] = useState<TaskFormErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wizStep, setWizStep] = useState(0);
  const wizStepRef = useRef<HTMLElement>(null);
  const wizScrollRef = useRef<HTMLDivElement>(null);
  /** Avançar do Básico exige título e critérios válidos; ir além exige um responsável escolhido. */
  const goTo = (to: number) => {
    if (to > 0) {
      const found = validateTaskForm({
        title,
        description,
        criteria: criteria.map((c) => c.text),
      });
      setErrors(found);
      if (Object.keys(found).length > 0) {
        setWizStep(0);
        return;
      }
    }
    if (to > 1 && !assignee) return;
    setWizStep(to);
  };
  const pick = parseAssignee(assignee);
  const pickedAgent =
    pick?.kind === 'agent' ? agents.find((a) => a.id === pick.id) : undefined;
  const pickedTeam =
    pick?.kind === 'team' ? teams.find((x) => x.id === pick.id) : undefined;
  const pickedPerson =
    pick?.kind === 'member' ? people.find((p) => p.id === pick.id) : undefined;
  const reviewAssignee = pickedAgent
    ? `@${pickedAgent.handle} · ${pickedAgent.name}`
    : (pickedTeam?.name ?? pickedPerson?.name ?? '—');
  const pickedVerifier = agents.find((a) => a.id === verifier);
  const reviewVerifier = pickedVerifier
    ? `@${pickedVerifier.handle} · ${pickedVerifier.name}`
    : t('taskVerifierDefault');
  const reviewRows: [string, string][] = [
    [t('taskTitle'), title.trim() || '—'],
    [t('taskAssignTo'), reviewAssignee],
    [t('taskVerifier'), reviewVerifier],
    [t('taskCriteria'), String(criteria.filter((c) => c.text.trim()).length)],
    [
      t('taskSubtasksOptional'),
      String(subtasks.filter((s) => s.title.trim()).length),
    ],
    [
      t('taskDueTitle'),
      dueDate ? [dueDate, dueTime].filter(Boolean).join(' ') : '—',
    ],
  ];
  const wizSteps: WizardStep[] = [0, 1, 2, 3].map((i) => ({
    name: t(`taskWizName_${i}`),
    title: t(`taskWizTitle_${i}`),
    help: t(`taskWizHelp_${i}`),
  }));
  const wizLast = wizStep === wizSteps.length - 1;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const found = validateTaskForm({
      title,
      description,
      criteria: criteria.map((c) => c.text),
    });
    setErrors(found);
    setServerError(null);
    const ref = parseAssignee(assignee);
    if (Object.keys(found).length > 0 || (!editing && !ref)) return;
    setBusy(true);
    try {
      const cleaned = criteria
        .map((c) => ({ ...c, text: c.text.trim() }))
        .filter((c) => c.text);
      const dueAt = joinDue(dueDate, dueTime);
      // edição: só manda o prazo e o lembrete quando mudaram (o resto do PATCH segue como antes)
      const dueChanged =
        dueDate !== initialDue.date ||
        (!!dueDate && dueTime !== initialDue.time);
      const reminderChanged =
        !!dueDate &&
        reminder !==
          (initial?.reminderOffsetMinutes ?? DEFAULT_REMINDER_MINUTES);
      if (onSubmitEdit)
        await onSubmitEdit({
          title: title.trim(),
          description: description.trim(),
          criteria: cleaned.map((c) =>
            c.id ? { id: c.id, text: c.text } : { text: c.text },
          ),
          ...(dueChanged || reminderChanged
            ? { dueAt, ...(dueAt ? { reminderOffsetMinutes: reminder } : {}) }
            : {}),
        });
      else
        await onSubmit?.({
          title: title.trim(),
          ...(description.trim() ? { description: description.trim() } : {}),
          criteria: cleaned.map((c) => c.text),
          assignee: ref as NonNullable<typeof ref>,
          ...(verifier ? { verifierAgentId: verifier } : {}),
          ...(dueAt ? { dueAt, reminderOffsetMinutes: reminder } : {}),
          ...(followUp.mode !== 'default'
            ? {
                followUp: followUp.mode,
                ...(followUp.mode === 'checkups'
                  ? { followUpInterval: followUp.interval }
                  : {}),
              }
            : {}),
          channelDisplay,
          ...(originChannelId ? { originChannelId } : {}),
          ...(originChannelId && initial?.sourceMessageId
            ? { originMessageId: initial.sourceMessageId }
            : {}),
          ...(subtasks.some((x) => x.title.trim())
            ? {
                subtasks: subtasks
                  .filter((x) => x.title.trim())
                  .map((x) => ({
                    title: x.title.trim(),
                    assignee:
                      parseAssignee(x.assignee || assignee) ??
                      (ref as NonNullable<typeof ref>),
                  })),
              }
            : {}),
        });
      onClose();
    } catch (err) {
      setServerError(
        taskErrorKey(err instanceof ApiError ? err.code : undefined),
      );
    } finally {
      setBusy(false);
    }
  };

  const basicFields = (
    <>
      <label>
        {t('taskTitle')}
        <input
          className="ay-field"
          // biome-ignore lint/a11y/noAutofocus: o modal abre no primeiro campo (README §5)
          autoFocus={inModal}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={!!errors.title}
        />
      </label>
      {errors.title && (
        <small className="ay-error" role="alert">
          {t(errors.title === 'required' ? 'taskErrTitle' : 'taskErrTooLong')}
        </small>
      )}
      <label>
        {t('taskDescription')}
        <textarea
          className="ay-field"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          aria-invalid={!!errors.description}
        />
      </label>
      {errors.description && (
        <small className="ay-error" role="alert">
          {t('taskErrTooLong')}
        </small>
      )}
      <fieldset>
        <legend>{t('taskCriteria')}</legend>
        {criteria.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista editável posicional
          <div className="ay-criterion-row" key={i}>
            <input
              className="ay-field"
              aria-label={t('taskCriterionN', { n: i + 1 })}
              value={c.text}
              onChange={(e) =>
                setCriteria(
                  criteria.map((x, j) =>
                    j === i ? { ...x, text: e.target.value } : x,
                  ),
                )
              }
            />
            <button
              type="button"
              className="ay-btn ghost sm"
              aria-label={t('taskCriterionRemove', { n: i + 1 })}
              disabled={criteria.length === 1}
              onClick={() => setCriteria(criteria.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="ay-btn ghost sm"
          disabled={criteria.length >= MAX_CRITERIA}
          onClick={() => setCriteria([...criteria, { text: '' }])}
        >
          {t('taskCriterionAdd')}
        </button>
        {errors.criteria && (
          <small className="ay-error" role="alert">
            {t(
              errors.criteria === 'min'
                ? 'taskErrCriteriaMin'
                : errors.criteria === 'max'
                  ? 'taskErrCriteriaMax'
                  : 'taskErrTooLong',
            )}
          </small>
        )}
      </fieldset>
    </>
  );
  const dueFields = (
    <>
      <fieldset>
        <legend>{t('taskDueTitle')}</legend>
        <div className="ay-two">
          <label>
            {t('taskDueDate')}
            <input
              className="ay-field"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </label>
          <label>
            {t('taskDueTime')}
            <input
              className="ay-field"
              type="time"
              value={dueTime}
              disabled={!dueDate}
              onChange={(e) => setDueTime(e.target.value)}
            />
          </label>
        </div>
        <label>
          {t('taskReminder')}
          <select
            className="ay-field"
            value={String(reminder)}
            disabled={!dueDate}
            onChange={(e) => setReminder(Number(e.target.value))}
          >
            {(REMINDER_OPTIONS.includes(reminder)
              ? REMINDER_OPTIONS
              : [...REMINDER_OPTIONS, reminder].sort((a, b) => a - b)
            ).map((n) => {
              const part = reminderParts(n);
              return (
                <option key={n} value={String(n)}>
                  {t('taskReminderBefore', {
                    n: part.n,
                    unit: t(`dueUnit_${part.unit}`),
                  })}
                </option>
              );
            })}
          </select>
        </label>
        <small className="ay-panel-hint">{t('taskDueHint')}</small>
      </fieldset>
    </>
  );
  const assigneeFields = (
    <>
      {!assignee && (
        <p className="ay-error" role="alert">
          {t('taskNoAgents')}
        </p>
      )}
      <div className="ay-two">
        <label>
          {t('taskAssignTo')}
          <select
            className="ay-field"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
          >
            <AssigneeOptions
              agents={agents}
              teams={teams}
              people={people}
              selfId={selfId}
            />
          </select>
        </label>
        <label>
          {t('taskVerifier')}
          <select
            className="ay-field"
            value={verifier}
            onChange={(e) => setVerifier(e.target.value)}
          >
            <option value="">{t('taskVerifierDefault')}</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                @{a.handle} · {a.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>{t('taskSubtasksOptional')}</legend>
        {subtasks.map((st, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista editável posicional
          <div className="ay-subtask-row" key={i}>
            <input
              className="ay-field"
              aria-label={t('taskSubtaskRow', { n: i + 1 })}
              placeholder={t('taskSubtaskPlaceholder')}
              value={st.title}
              onChange={(e) =>
                setSubtasks(
                  subtasks.map((x, j) =>
                    j === i ? { ...x, title: e.target.value } : x,
                  ),
                )
              }
            />
            <select
              className="ay-field"
              aria-label={t('taskSubtaskAssignee', { n: i + 1 })}
              value={st.assignee}
              onChange={(e) =>
                setSubtasks(
                  subtasks.map((x, j) =>
                    j === i ? { ...x, assignee: e.target.value } : x,
                  ),
                )
              }
            >
              <option value="">{t('taskSubtaskSame')}</option>
              <AssigneeOptions
                agents={agents}
                teams={teams}
                people={people}
                selfId={selfId}
              />
            </select>
            <button
              type="button"
              className="ay-btn ghost sm"
              aria-label={t('taskSubtaskRemove', { n: i + 1 })}
              onClick={() => setSubtasks(subtasks.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          className="ay-btn ghost sm"
          disabled={subtasks.length >= 9}
          onClick={() =>
            setSubtasks([...subtasks, { title: '', assignee: '' }])
          }
        >
          <Plus size={14} aria-hidden="true" /> {t('taskSubtaskAddRow')}
        </button>
      </fieldset>
    </>
  );
  const followFields = (
    <>
      <fieldset>
        <legend>{t('followUpTaskTitle')}</legend>
        <FollowUpPicker
          label={t('followUpTaskLabel')}
          value={followUp}
          allowDefault
          onChange={setFollowUp}
        />
      </fieldset>
      <fieldset>
        <legend>{t('channelDisplayLabel')}</legend>
        <ChannelDisplayPicker
          label={t('channelDisplayLabel')}
          value={channelDisplay}
          onChange={setChannelDisplay}
        />
      </fieldset>
    </>
  );
  if (editing)
    return (
      <form
        className={inModal ? 'ay-taskform ay-modal-form' : 'ay-taskform'}
        aria-label={t(editing ? 'taskEditTitle' : 'taskNew')}
        onSubmit={submit}
        noValidate
      >
        {!inModal && <h3>{t(editing ? 'taskEditTitle' : 'taskNew')}</h3>}
        {basicFields}
        {dueFields}
        {serverError && (
          <p className="ay-error" role="alert">
            {t(serverError)}
          </p>
        )}
        <div className="ay-taskform-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={!editing && !assignee}
          >
            {t(editing ? 'taskSave' : 'taskCreate')}
          </Button>
        </div>
      </form>
    );
  return (
    <Wizard
      label={t('taskNew')}
      steps={wizSteps}
      step={wizStep}
      countText={`${t('routineWizStepOf', { n: wizStep + 1, total: wizSteps.length })} · ${wizSteps[wizStep]?.name ?? ''}`}
      progressLabel={t('taskWizSteps')}
      gotoLabel={(name) => t('routineWizGoto', { name })}
      onGoto={goTo}
      onSubmit={(e) => {
        e.preventDefault();
        if (wizLast) void submit(e);
        else goTo(wizStep + 1);
      }}
      stepRef={wizStepRef}
      scrollRef={wizScrollRef}
      busy={busy}
      last={wizLast}
      labels={{
        cancel: t('cancel'),
        back: t('taskWizBack'),
        next: t('taskWizNext'),
        submit: t('taskCreate'),
      }}
      onCancel={onClose}
      onBack={() => goTo(wizStep - 1)}
      onNext={() => goTo(wizStep + 1)}
    >
      {wizStep === 0 && <div className="ay-stack-form">{basicFields}</div>}
      {wizStep === 1 && <div className="ay-stack-form">{assigneeFields}</div>}
      {wizStep === 2 && (
        <div className="ay-stack-form">
          {dueFields}
          {followFields}
        </div>
      )}
      {wizStep === 3 && (
        <div className="ay-stack-form">
          <ReviewRows rows={reviewRows} />
          {serverError && (
            <p className="ay-error" role="alert">
              {t(serverError)}
            </p>
          )}
        </div>
      )}
    </Wizard>
  );
}

/** Opções de "Atribuir a": agentes, times e pessoas (valor `kind:id`). */
export function AssigneeOptions({
  agents,
  teams,
  people,
  selfId,
}: TaskFormPeople) {
  const { t } = useTranslation();
  return (
    <>
      {agents.length > 0 && (
        <optgroup label={t('tasksGroupAgents')}>
          {agents.map((a) => (
            <option key={a.id} value={`agent:${a.id}`}>
              @{a.handle} · {a.name}
            </option>
          ))}
        </optgroup>
      )}
      {teams.length > 0 && (
        <optgroup label={t('tasksGroupTeams')}>
          {teams.map((x) => (
            <option key={x.id} value={`team:${x.id}`}>
              {x.name}
            </option>
          ))}
        </optgroup>
      )}
      {people.length > 0 && (
        <optgroup label={t('tasksGroupPeople')}>
          {people.map((p) => (
            <option key={p.id} value={`member:${p.id}`}>
              {p.id === selfId ? t('assigneeMe', { name: p.name }) : p.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}
