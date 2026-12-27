/**
 * Configurações → Modelos de IA (docs/specs/passo-15/02-provedores-de-ia.md, wireframe 08): quem usa cada provedor e
 * o cadastro deles. Criar = modal; editar = painel; membro só lê.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, Plus } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../chat/api';
import {
  draftSig,
  EditPanel,
  ErrorBar,
  GroupTitle,
  ListRow,
  ListSkeleton,
  NameCell,
  OwnerStrip,
  SectionHeader,
  SetTable,
  SettingsGroup,
  SettingsRow,
} from '../components/settings/parts';
import { agentsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Modal } from '../ui/Modal';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import {
  type Decision,
  fetchModelsApi,
  type ModelProvider,
  type ModelProviderKind,
  type ModelsApi,
  type ModelsData,
  modelsKey,
  modelsRefetchInterval,
  type TestInput,
  type TestResult,
} from './api';
import { GptLogins } from './GptLogins';

/** Atalhos do cadastro: DeepSeek e OpenRouter são o tipo compatível já preenchido. */
type Choice = ModelProviderKind | 'deepseek' | 'openrouter';
type Preset = {
  kind: ModelProviderKind;
  name: string;
  baseUrl?: string;
  model?: string;
  modelExample?: string;
};
const PRESETS: Record<Choice, Preset> = {
  anthropic: { kind: 'anthropic', name: 'Claude API' },
  claude_subscription: { kind: 'claude_subscription', name: 'Claude' },
  chatgpt_subscription: { kind: 'chatgpt_subscription', name: 'ChatGPT' },
  deepseek: {
    kind: 'anthropic_compatible',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/anthropic',
    model: 'deepseek-flash[1m]',
  },
  openrouter: {
    kind: 'anthropic_compatible',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api',
    modelExample: 'fabricante/modelo',
  },
  anthropic_compatible: { kind: 'anthropic_compatible', name: '' },
  openai_compatible: { kind: 'openai_compatible', name: '' },
  jev: { kind: 'jev', name: 'Jev', modelExample: 'jev-latest' },
};
const CHOICES = Object.keys(PRESETS) as Choice[];
const isCustom = (kind: ModelProviderKind) =>
  kind === 'anthropic_compatible' || kind === 'openai_compatible';
/** Assinaturas: sem chave e sem endereço; servem só a agentes. */
const isSubscription = (kind: ModelProviderKind) =>
  kind === 'claude_subscription' || kind === 'chatgpt_subscription';
const KNOWN_ERRORS = [
  'name_taken',
  'key_required',
  'invalid_url',
  'model_required',
  'key_unreadable',
];

function useErrorText() {
  const { t } = useTranslation();
  return (error: unknown) =>
    error instanceof ApiError && error.code && KNOWN_ERRORS.includes(error.code)
      ? t(`modelsErr_${error.code}`)
      : t('modelsSaveFailed');
}

/** "Testar conexão" com o resultado ao lado; some quando o que foi testado muda. */
function TestButton({
  api,
  orgId,
  input,
  disabled = false,
}: {
  api: ModelsApi;
  orgId: string;
  input: TestInput;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{
    sig: string;
    ok: boolean;
    text: string;
  } | null>(null);
  const sig = JSON.stringify(input);
  const describe = (result: TestResult) => {
    if (!result.ok)
      return t(`modelsTest_${result.reason}`, {
        status: result.status ?? '',
        detail: result.detail ?? '',
        interpolation: { escapeValue: false },
      }).trim();
    return result.answer
      ? t('modelsTestDecision', {
          ms: result.latencyMs,
          answer: result.answer,
          confidence: (result.confidence ?? 0).toFixed(2),
        })
      : t('modelsTestOk', { ms: result.latencyMs });
  };
  const run = async () => {
    setBusy(true);
    setDone(null);
    try {
      const result = await api.test(orgId, input);
      setDone({ sig, ok: result.ok, text: describe(result) });
    } catch (error) {
      setDone({ sig, ok: false, text: errorText(error) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ay-models-test">
      <Button
        size="sm"
        loading={busy}
        disabled={disabled}
        onClick={() => void run()}
      >
        {t('modelsTest')}
      </Button>
      <span role="status">
        {done && done.sig === sig && (
          <span className={done.ok ? 'ok' : 'bad'}>{done.text}</span>
        )}
      </span>
    </div>
  );
}

type Draft = {
  name: string;
  baseUrl: string;
  model: string;
  /** `null` = manter a chave salva. */
  key: string | null;
};

/** Campos comuns de criar e editar. */
function ProviderFields({
  kind,
  hintKey,
  modelExample,
  draft,
  onChange,
  saved,
  error,
}: {
  kind: ModelProviderKind;
  hintKey: Choice;
  modelExample?: string | undefined;
  draft: Draft;
  onChange: (next: Draft) => void;
  saved?: ModelProvider;
  error?: string | null;
}) {
  const { t } = useTranslation();
  const uid = useId();
  const custom = isCustom(kind);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const moved = !!saved?.hasKey && draft.baseUrl !== (saved.baseUrl ?? '');
  const keepsKey = draft.key === null && !moved;
  return (
    <>
      <label className="ay-label">
        {t('modelsName')}
        <input
          className="ay-field"
          value={draft.name}
          maxLength={80}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      {custom && (
        <label className="ay-label">
          {t('modelsUrl')}
          <input
            className="ay-field"
            type="url"
            value={draft.baseUrl}
            maxLength={500}
            placeholder={
              kind === 'openai_compatible'
                ? 'https://…/v1'
                : 'https://…/anthropic'
            }
            onChange={(e) => set({ baseUrl: e.target.value })}
          />
          <small className="ay-hint-inline">{t(`modelsUrlHint_${kind}`)}</small>
        </label>
      )}
      {kind === 'chatgpt_subscription' ? null : keepsKey ? (
        <div className="ay-label">
          <span>{t('modelsKey')}</span>
          <div className="ay-secret">
            <span className="ay-secret-set">
              {t(saved?.hasKey ? 'secretSet' : 'modelsKeyNone')}
            </span>
            <Button
              size="sm"
              aria-label={t('secretSwapNamed', { name: t('modelsKey') })}
              onClick={() => set({ key: '' })}
            >
              {t('secretSwap')}
            </Button>
          </div>
        </div>
      ) : (
        <label className="ay-label">
          {t(custom && !moved ? 'modelsKeyOptional' : 'modelsKey')}
          <input
            className="ay-field"
            type="password"
            autoComplete="off"
            value={draft.key ?? ''}
            aria-describedby={`${uid}-key`}
            onChange={(e) => set({ key: e.target.value })}
          />
          <small className="ay-hint-inline" id={`${uid}-key`}>
            {moved ? t('modelsUrlKey') : t(`modelsKeyHint_${hintKey}`)}
          </small>
        </label>
      )}
      {kind !== 'claude_subscription' && (
        <label className="ay-label">
          {t('modelsModel')}
          <input
            className="ay-field"
            value={draft.model}
            maxLength={200}
            placeholder={modelExample}
            onChange={(e) => set({ model: e.target.value })}
          />
          <small className="ay-hint-inline">
            {t(custom ? 'modelsModelHint' : 'modelsModelOptional')}
          </small>
        </label>
      )}
      {kind === 'anthropic_compatible' && (
        <p className="ay-panel-hint">{t('modelsCostHint')}</p>
      )}
      {kind === 'claude_subscription' && (
        <p className="ay-panel-hint">{t('modelsTestSubscription')}</p>
      )}
      {error && (
        <p className="ay-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** O que falta para salvar ou testar. */
function incomplete(
  kind: ModelProviderKind,
  draft: Draft,
  saved?: ModelProvider,
) {
  if (isCustom(kind)) {
    const moved = !!saved?.hasKey && draft.baseUrl !== (saved.baseUrl ?? '');
    return (
      !draft.baseUrl.trim() || !draft.model.trim() || (moved && !draft.key)
    );
  }
  if (kind === 'chatgpt_subscription') return false;
  return !draft.key?.trim() && !saved?.hasKey;
}

const payload = (kind: ModelProviderKind, draft: Draft) => ({
  ...(draft.key?.trim() ? { key: draft.key.trim() } : {}),
  ...(isCustom(kind) ? { baseUrl: draft.baseUrl.trim() } : {}),
  ...(kind === 'claude_subscription'
    ? {}
    : { model: draft.model.trim() || null }),
});

function NewProviderModal({
  api,
  orgId,
  onClose,
  onSaved,
  onCreated,
}: {
  api: ModelsApi;
  orgId: string;
  onClose: () => void;
  onSaved: () => void;
  onCreated: (provider: ModelProvider) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const from = (choice: Choice): Draft => ({
    name: PRESETS[choice].name,
    baseUrl: PRESETS[choice].baseUrl ?? '',
    model: PRESETS[choice].model ?? '',
    key: '',
  });
  const [choice, setChoice] = useState<Choice>('anthropic');
  const [draft, setDraft] = useState(() => from('anthropic'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { kind, modelExample } = PRESETS[choice];
  const blocked = incomplete(kind, draft);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await api.create(orgId, {
        name: draft.name.trim(),
        kind,
        ...payload(kind, draft),
      });
      toast.push({ tone: 'ok', text: t('modelsCreated') });
      onSaved();
      onClose();
      onCreated(created);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={t('modelsNew')} onClose={onClose}>
      <form
        className="ay-stack-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked && draft.name.trim() && !busy) void create();
        }}
      >
        <label className="ay-label">
          {t('modelsKind')}
          <select
            className="ay-field"
            value={choice}
            onChange={(e) => {
              const next = e.target.value as Choice;
              setChoice(next);
              setDraft(from(next));
              setError(null);
            }}
          >
            {CHOICES.map((id) => (
              <option key={id} value={id}>
                {id === 'deepseek' || id === 'openrouter'
                  ? PRESETS[id].name
                  : t(`modelsKind_${id}`)}
              </option>
            ))}
          </select>
          <small className="ay-hint-inline">
            {t(
              isSubscription(kind)
                ? 'modelsServesAgents'
                : kind === 'jev' || kind === 'openai_compatible'
                  ? 'modelsServesDecisions'
                  : 'modelsServesBoth',
            )}
          </small>
        </label>
        <ProviderFields
          kind={kind}
          hintKey={choice}
          modelExample={modelExample}
          draft={draft}
          onChange={setDraft}
          error={error}
        />
        {!isSubscription(kind) && (
          <TestButton
            api={api}
            orgId={orgId}
            input={{ kind, ...payload(kind, draft) }}
            disabled={blocked}
          />
        )}
        <div className="ay-modal-actions">
          <Button variant="ghost" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={blocked || !draft.name.trim()}
          >
            {t('modelsCreate')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ProviderEditor({
  api,
  orgId,
  provider,
  readOnly,
  onClose,
  onSaved,
}: {
  api: ModelsApi;
  orgId: string;
  provider: ModelProvider;
  readOnly: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const initial: Draft = {
    name: provider.name,
    baseUrl: provider.baseUrl ?? '',
    model: provider.model ?? '',
    key: null,
  };
  const [edited, setEdited] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const draft = edited ?? initial;
  const { kind } = provider;
  const blocked = incomplete(kind, draft, provider);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.update(orgId, provider.id, {
        name: draft.name.trim(),
        ...payload(kind, draft),
      });
      onSaved();
      setEdited(null);
      toast.push({ tone: 'ok', text: t('modelsSaved') });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.remove(orgId, provider.id);
      onSaved();
      toast.push({ tone: 'ok', text: t('modelsDeleted') });
      onClose();
    } catch {
      setConfirm(false);
      toast.push({ tone: 'bad', text: t('modelsSaveFailed') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <EditPanel
      title={provider.name}
      dirty={!!edited && draftSig(edited) !== draftSig(initial)}
      readOnly={readOnly}
      busy={busy}
      saveBlocked={blocked || !draft.name.trim()}
      onSave={() => void save()}
      onDiscard={() => {
        setEdited(null);
        setError(null);
      }}
      onClose={onClose}
      danger={
        <div className="ay-danger-zone">
          <b>{t('modelsDangerTitle')}</b>
          <p>{t('modelsDangerBody')}</p>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            {t('modelsDelete', { name: provider.name })}
          </Button>
        </div>
      }
    >
      <div className="ay-stack-form">
        <p className="ay-panel-hint">{t(`modelsKind_${kind}`)}</p>
        <ProviderFields
          kind={kind}
          hintKey={kind}
          draft={draft}
          onChange={setEdited}
          saved={provider}
          error={error}
        />
        {kind === 'chatgpt_subscription' && (
          <GptLogins
            api={api}
            orgId={orgId}
            provider={provider}
            isOwner={!readOnly}
            onChanged={onSaved}
          />
        )}
        {!readOnly && !isSubscription(kind) && (
          <TestButton
            api={api}
            orgId={orgId}
            input={{ id: provider.id, ...payload(kind, draft) }}
            disabled={blocked}
          />
        )}
      </div>
      {confirm && (
        <Dialog
          title={t('modelsDeleteTitle', { name: provider.name })}
          message={t('modelsDeleteBody', { count: provider.agentCount })}
          confirmLabel={t('modelsDeleteConfirm')}
          danger
          loading={busy}
          onCancel={() => setConfirm(false)}
          onConfirm={() => void remove()}
        />
      )}
    </EditPanel>
  );
}

const envName = (data: ModelsData, rules: string) =>
  data.decisionFromEnv ?? rules;

function DecisionEditor({
  api,
  orgId,
  data,
  readOnly,
  onClose,
  onSaved,
}: {
  api: ModelsApi;
  orgId: string;
  data: ModelsData;
  readOnly: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const errorText = useErrorText();
  const uid = useId();
  const saved = data.settings.decision;
  const initial = {
    who: saved.providerId ?? saved.mode,
    model: saved.model ?? '',
    minConfidence: String(saved.minConfidence),
    timeoutMs: String(saved.timeoutMs),
  };
  const [edited, setEdited] = useState<typeof initial | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = edited ?? initial;
  const set = (patch: Partial<typeof initial>) =>
    setEdited({ ...draft, ...patch });
  const options = data.providers.filter((p) => p.serves.decisions);
  const provider = options.find((p) => p.id === draft.who);
  const confidence = Number(draft.minConfidence.replace(',', '.'));
  const timeout = Number(draft.timeoutMs);
  const badConfidence =
    !draft.minConfidence.trim() || !(confidence >= 0 && confidence <= 1);
  const badTimeout =
    !Number.isInteger(timeout) || timeout < 500 || timeout > 60_000;
  const save = async () => {
    setBusy(true);
    setError(null);
    const decision: Partial<Decision> = provider
      ? {
          mode: 'provider',
          providerId: provider.id,
          model: draft.model.trim() || null,
          minConfidence: confidence,
          timeoutMs: timeout,
        }
      : { mode: draft.who === 'rules' ? 'rules' : 'env', providerId: null };
    try {
      await api.saveSettings(orgId, { decision });
      onSaved();
      toast.push({ tone: 'ok', text: t('modelsDecisionSaved') });
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <EditPanel
      title={t('modelsDecision')}
      dirty={!!edited && draftSig(edited) !== draftSig(initial)}
      readOnly={readOnly}
      busy={busy}
      saveBlocked={!!provider && (badConfidence || badTimeout)}
      onSave={() => void save()}
      onDiscard={() => {
        setEdited(null);
        setError(null);
      }}
      onClose={onClose}
    >
      <div className="ay-stack-form">
        <p className="ay-panel-hint">{t('modelsDecisionHint')}</p>
        <label className="ay-label">
          {t('modelsWho')}
          <select
            className="ay-field"
            value={draft.who}
            onChange={(e) => set({ who: e.target.value, model: '' })}
          >
            <option value="env">
              {t('modelsEnv', { name: envName(data, t('modelsRules')) })}
            </option>
            <option value="rules">{t('modelsRules')}</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {provider && (
          <>
            <label className="ay-label">
              {t('agentModel')}
              <input
                className="ay-field"
                value={draft.model}
                maxLength={200}
                placeholder={provider.model ?? ''}
                onChange={(e) => set({ model: e.target.value })}
              />
              <small className="ay-hint-inline">
                {t('modelsModelOptional')}
              </small>
            </label>
            <label className="ay-label">
              {t('modelsMinConfidence')}
              <input
                className="ay-field"
                inputMode="decimal"
                value={draft.minConfidence}
                aria-invalid={badConfidence || undefined}
                aria-describedby={`${uid}-conf`}
                onChange={(e) => set({ minConfidence: e.target.value })}
              />
              <small className="ay-hint-inline" id={`${uid}-conf`}>
                {t('modelsMinConfidenceHint')}
              </small>
            </label>
            <label className="ay-label">
              {t('modelsTimeout')}
              <input
                className="ay-field"
                inputMode="numeric"
                value={draft.timeoutMs}
                aria-invalid={badTimeout || undefined}
                aria-describedby={`${uid}-time`}
                onChange={(e) => set({ timeoutMs: e.target.value })}
              />
              <small className="ay-hint-inline" id={`${uid}-time`}>
                {t('modelsTimeoutHint')}
              </small>
            </label>
            {!readOnly && (
              <TestButton
                api={api}
                orgId={orgId}
                input={{
                  id: provider.id,
                  decision: true,
                  ...(draft.model.trim() ? { model: draft.model.trim() } : {}),
                }}
              />
            )}
          </>
        )}
        {error && (
          <p className="ay-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </EditPanel>
  );
}

function Usage({
  api,
  orgId,
  isOwner,
  data,
  onDecision,
  onSaved,
}: {
  api: ModelsApi;
  orgId: string;
  isOwner: boolean;
  data: ModelsData;
  onDecision: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const uid = useId();
  const [saving, setSaving] = useState<string | null>(null);
  const { agentProviderId, decision } = data.settings;
  const pick = async (id: string) => {
    setSaving(id);
    try {
      await api.saveSettings(orgId, { agentProviderId: id || null });
      onSaved();
      toast.push({ tone: 'ok', text: t('modelsAgentsSaved') });
    } catch {
      toast.push({ tone: 'bad', text: t('modelsSaveFailed') });
    } finally {
      setSaving(null);
    }
  };
  const decides =
    decision.mode === 'provider'
      ? data.providers.find((p) => p.id === decision.providerId)?.name
      : decision.mode === 'rules'
        ? t('modelsRules')
        : t('modelsEnv', { name: envName(data, t('modelsRules')) });
  return (
    <>
      <GroupTitle>{t('modelsUsage')}</GroupTitle>
      <SettingsGroup>
        <SettingsRow
          label={t('modelsAgents')}
          hint={t('modelsAgentsHint')}
          htmlFor={`${uid}-agents`}
          hintId={`${uid}-hint`}
        >
          <select
            id={`${uid}-agents`}
            className="ay-field"
            value={saving ?? agentProviderId ?? ''}
            disabled={!isOwner || saving !== null}
            aria-busy={saving !== null || undefined}
            aria-describedby={`${uid}-hint`}
            onChange={(e) => void pick(e.target.value)}
          >
            <option value="">{t('modelsMachine')}</option>
            {data.providers
              .filter((p) => p.serves.agents)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </SettingsRow>
        <SettingsRow label={t('modelsDecision')} hint={t('modelsDecisionHint')}>
          <span className="val">{decides}</span>
          <Button
            size="sm"
            aria-label={`${t(isOwner ? 'modelsConfigure' : 'modelsView')} ${t('modelsDecision')}`}
            onClick={onDecision}
          >
            {t(isOwner ? 'modelsConfigure' : 'modelsView')}
          </Button>
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}

export function ModelsSection({
  orgId,
  isOwner,
  api = fetchModelsApi,
}: {
  orgId: string;
  isOwner: boolean;
  api?: ModelsApi;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState<string | null>(null);
  const query = useQuery({
    queryKey: modelsKey(orgId),
    queryFn: () => api.load(orgId),
    enabled: !!orgId,
    // Login aguardando: o evento pode se perder, então busca de novo a cada 5 s.
    refetchInterval: (q) => modelsRefetchInterval(q.state.data),
  });
  // Apagar um provedor muda a escolha dos agentes que o usavam.
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: modelsKey(orgId) });
    void qc.invalidateQueries({ queryKey: agentsKey(orgId) });
  };
  const { data } = query;
  const editing = data?.providers.find((p) => p.id === open);
  const newButton = (
    <Button variant="primary" onClick={() => setOpen('new')}>
      <Plus size={14} aria-hidden="true" /> {t('modelsNew')}
    </Button>
  );
  const shared = { api, orgId, onClose: () => setOpen(null), onSaved: refresh };
  // Assinatura do ChatGPT: depois de criar, abre o painel para já conectar.
  const created = (p: ModelProvider) => {
    if (p.kind === 'chatgpt_subscription') setOpen(p.id);
  };
  return (
    <section aria-labelledby="set-models">
      <SectionHeader
        id="set-models"
        title={t('settingsModels')}
        description={t('settingsModelsIntro')}
        action={isOwner && !!data?.providers.length && newButton}
      />
      {!isOwner && <OwnerStrip text={t('modelsOwnerOnly')} />}
      {/* Com dados já na tela, a falha aparece acima e o que está aberto continua aberto. */}
      {query.isError && (
        <ErrorBar
          text={t('modelsLoadFailed')}
          onRetry={() => void query.refetch()}
        />
      )}
      {!data ? (
        !query.isError && <ListSkeleton />
      ) : (
        <>
          <Usage
            api={api}
            orgId={orgId}
            isOwner={isOwner}
            data={data}
            onDecision={() => setOpen('decision')}
            onSaved={refresh}
          />
          <GroupTitle count={data.providers.length || undefined}>
            {t('modelsProviders')}
          </GroupTitle>
          {data.providers.length === 0 ? (
            <div className="ay-skills-empty">
              <div className="ay-skills-empty-ill" aria-hidden="true">
                <Boxes size={30} aria-hidden="true" />
              </div>
              <h4>{t('modelsEmptyTitle')}</h4>
              <p>{t('modelsEmptyBody')}</p>
              {isOwner ? (
                newButton
              ) : (
                <p className="ay-panel-hint">{t('modelsEmptyAsk')}</p>
              )}
            </div>
          ) : (
            <>
              <SetTable
                label={t('modelsProviders')}
                cols="minmax(0,2fr) minmax(0,1.5fr) 90px 14px"
                head={[
                  t('modelsColName'),
                  t('modelsColUse'),
                  t('modelsAgents'),
                ]}
              >
                {data.providers.map((p) => (
                  <ListRow
                    key={p.id}
                    testId="provider-row"
                    picked={p.id === open}
                    onOpen={() => setOpen(p.id)}
                  >
                    <NameCell
                      icon={<Boxes size={16} aria-hidden="true" />}
                      title={p.name}
                      sub={[t(`modelsKind_${p.kind}`), p.model]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                    <div className="cc2">
                      {p.serves.agents && (
                        <Tag tone="info">{t('modelsUseAgents')}</Tag>
                      )}{' '}
                      {p.serves.decisions && (
                        <Tag tone="info">{t('modelsUseDecisions')}</Tag>
                      )}{' '}
                      {p.kind === 'chatgpt_subscription' && (
                        <Tag
                          tone={
                            p.logins?.some((l) => l.status === 'connected')
                              ? 'ok'
                              : 'accent'
                          }
                        >
                          {t(
                            p.logins?.some((l) => l.status === 'connected')
                              ? 'gptState_connected'
                              : 'gptState_disconnected',
                          )}
                        </Tag>
                      )}
                    </div>
                    <div className="cc4">
                      {t('modelsAgentCount', { count: p.agentCount })}
                    </div>
                  </ListRow>
                ))}
              </SetTable>
              <p className="ay-set-note">{t('modelsNote')}</p>
            </>
          )}
          {open === 'new' && isOwner && (
            <NewProviderModal {...shared} onCreated={created} />
          )}
          {open === 'decision' && (
            <DecisionEditor {...shared} data={data} readOnly={!isOwner} />
          )}
          {editing && (
            <ProviderEditor
              key={editing.id}
              {...shared}
              provider={editing}
              readOnly={!isOwner}
            />
          )}
        </>
      )}
    </section>
  );
}
