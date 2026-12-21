import { AgentAvatar } from '@agents-yard/ui';
import { useQuery } from '@tanstack/react-query';
import {
  Check as CheckIcon,
  Info,
  KeyRound,
  LockKeyhole,
  Plug,
  Plus,
  Search,
  SquareTerminal,
  TriangleAlert,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type {
  AgentDTO,
  CliPresetDTO,
  CliToolDTO,
  ConnectorInstallInput,
  ConnectorPresetDTO,
  LocalizedText,
  McpPresetDTO,
  McpServerDTO,
  PresetSecretField,
} from '../chat/types';
import { CONNECTOR_CATEGORIES, type ConnectorCategory } from '../chat/types';
import {
  cliToolsKey,
  connectorCatalogKey,
  mcpServersKey,
} from '../connections/cache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { Tag, type TagTone } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import {
  AgentCount,
  BinaryStatus,
  type Check,
  CliEditor,
  ConnectionsEmpty,
  McpEditor,
  mcpStatusTag,
  NewCliModal,
  NewMcpModal,
  TrustedSwitch,
  useBinaryCheck,
  useConnect,
  useReferenceAgent,
  useRefresh,
} from './ConnectionsSettings';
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
} from './settings/parts';
import {
  AgentPicker,
  linkedIdsOf,
  TrustedUnlinkedStrip,
  trustedUnlinked,
} from './TrustedUnlinked';
import { Wizard, type WizardStep } from './Wizard';
import { useWheelScrollX } from '../ui/useWheelScrollX';

export type ConnectorKind = 'all' | 'mcp' | 'cli';
type Os = 'macos' | 'linux';

/* ------------------------------------------------------------------ helpers */

const useLoc = () => {
  const { i18n } = useTranslation();
  return (x: LocalizedText) =>
    (i18n.language === 'en-US' ? x['en-US'] : x['pt-BR']) || x['pt-BR'];
};

const hueOf = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
};

/** Monograma colorido: placeholder do `iconKey` (o ícone final vem depois). */
function Monogram({
  preset,
  large = false,
}: {
  preset: ConnectorPresetDTO;
  large?: boolean;
}) {
  const loc = useLoc();
  return (
    <span
      className={`ay-mono-ico${large ? ' lg' : ''}`}
      style={{ '--h': hueOf(preset.iconKey) } as React.CSSProperties}
      aria-hidden="true"
    >
      {loc(preset.name).slice(0, 1).toUpperCase()}
    </span>
  );
}

const KindTag = ({ kind }: { kind: 'mcp' | 'cli' }) => (
  <Tag tone="info" className="ay-kind">
    {kind === 'mcp' ? 'MCP' : 'CLI'}
  </Tag>
);

type PresetRow = McpServerDTO | CliToolDTO;

/** Quando o cartão conecta/adiciona direto, sem formulário (OAuth puro ou sem autenticação). */
const isQuick = (p: ConnectorPresetDTO) =>
  p.kind === 'mcp' &&
  !p.secretFields.length &&
  (p.auth === 'oauth' || p.auth === 'none') &&
  !p.oauthApp &&
  !p.restricted &&
  !p.localLogin;

type PresetState =
  | { kind: 'none' }
  | {
      kind:
        | 'ok'
        | 'ready'
        | 'expired'
        | 'notfound'
        | 'disconnected'
        | 'pending';
      tone: TagTone;
      label: string;
    };

function stateOf(p: ConnectorPresetDTO): PresetState {
  if (!p.installed) return { kind: 'none' };
  if (p.kind === 'mcp') {
    if (p.auth === 'oauth') {
      if (p.oauthStatus === 'connected')
        return { kind: 'ok', tone: 'ok', label: 'connStateConnected' };
      if (p.oauthStatus === 'expired')
        return { kind: 'expired', tone: 'warn', label: 'connStateExpired' };
      if (p.oauthStatus === 'pending')
        return { kind: 'pending', tone: 'info', label: 'mcpStatusPending' };
      return {
        kind: 'disconnected',
        tone: 'info',
        label: 'connStateDisconnected',
      };
    }
    return p.auth === 'header'
      ? { kind: 'ok', tone: 'ok', label: 'connStateConnected' }
      : { kind: 'ready', tone: 'ok', label: 'connStateReady' };
  }
  if (p.availability === 'missing')
    return { kind: 'notfound', tone: 'warn', label: 'connStateNotFound' };
  return p.envFields.length || p.loginHint
    ? { kind: 'ok', tone: 'ok', label: 'connStateConnected' }
    : { kind: 'ready', tone: 'ok', label: 'connStateReady' };
}

/** O instalado manda: o `auth`/estado OAuth reais do registro valem mais que o do preset. */
function withRow(
  p: ConnectorPresetDTO,
  row: PresetRow | undefined,
): ConnectorPresetDTO {
  if (p.kind !== 'mcp' || !row || !('auth' in row)) return p;
  return { ...p, auth: row.auth, oauthStatus: row.oauthStatus };
}

/** Comando copiável (nunca executado pelo produto). */
function CodeBox({ text }: { text: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <div className="ay-codebox">
      <code>{text}</code>
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          try {
            void navigator.clipboard?.writeText(text);
          } catch {
            /* sem área de transferência: só o aviso */
          }
          setCopied(true);
          toast.push({ tone: 'ok', text: t('connCopiedToast') });
        }}
      >
        {copied ? (
          <>
            {t('connCopied')} <CheckIcon size={14} aria-hidden="true" />
          </>
        ) : (
          t('connCopy')
        )}
      </Button>
    </div>
  );
}

function OsPicker({
  value,
  onChange,
}: {
  value: Os;
  onChange: (os: Os) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-ossel" role="radiogroup" aria-label={t('connOsLabel')}>
      {(['macos', 'linux'] as const).map((os) => (
        // biome-ignore lint/a11y/useSemanticElements: segmento de rádio estilizado
        <button
          type="button"
          role="radio"
          key={os}
          aria-checked={value === os}
          className={value === os ? 'on' : ''}
          onClick={() => onChange(os)}
        >
          {os === 'macos' ? 'macOS' : 'Linux'}
        </button>
      ))}
    </div>
  );
}

/** Campo fixo do preset: somente leitura, borda tracejada e cadeado. */
function FixedField({ label, value }: { label: string; value: string }) {
  return (
    <div className="ay-rof">
      <span className="k">{label}</span>
      <div className="v">
        <code>{value}</code>
        <i aria-hidden="true">
          <LockKeyhole size={14} aria-hidden="true" />
        </i>
      </div>
    </div>
  );
}

function fixedFields(
  p: ConnectorPresetDTO,
  t: (k: string) => string,
): ReactNode {
  if (p.kind === 'cli')
    return <FixedField label={t('connFixedCommand')} value={p.command} />;
  return (
    <>
      {p.transport === 'http' ? (
        <FixedField label={t('connFixedUrl')} value={p.url ?? ''} />
      ) : (
        <FixedField
          label={t('connFixedCommand')}
          value={[p.command, ...(p.args ?? [])].join(' ')}
        />
      )}
      <FixedField label={t('connFixedTransport')} value={p.transport} />
    </>
  );
}

function WhereToGet({ field }: { field: PresetSecretField }) {
  const { t } = useTranslation();
  const loc = useLoc();
  return (
    <small className="ay-hint-inline">
      {loc(field.help)}{' '}
      {field.whereToGet && (
        <a href={field.whereToGet} target="_blank" rel="noopener noreferrer">
          {t('connWhereToGet')}
        </a>
      )}
    </small>
  );
}

/** Campo de segredo do preset (senha). O rótulo leva o nome da variável, como no wireframe. */
function SecretInput({
  field,
  value,
  onChange,
}: {
  field: PresetSecretField;
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  return (
    <div className="ay-label">
      <label>
        <span>
          {loc(field.label)} <span className="mono hint">{field.name}</span>
          {field.optional && (
            <>
              {' '}
              <Tag tone="info">{t('connOptional')}</Tag>
            </>
          )}
        </span>
        <input
          className="ay-field"
          type="password"
          autoComplete="new-password"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <WhereToGet field={field} />
    </div>
  );
}

const filled = (values: Record<string, string>) =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''));

/* ------------------------------------------------------------ instalação */

type Submit = (
  preset: ConnectorPresetDTO,
  input: ConnectorInstallInput,
) => Promise<boolean>;

function ModalHead({ preset }: { preset: ConnectorPresetDTO }) {
  const { t } = useTranslation();
  const loc = useLoc();
  return (
    <div className="ay-addhead">
      <Monogram preset={preset} large />
      <div>
        <b>{loc(preset.name)}</b>
        <small>
          {t(preset.kind === 'cli' ? 'connSubCli' : 'connSubMcp', {
            desc: loc(preset.description),
          })}
        </small>
      </div>
    </div>
  );
}

/** Passo de agentes do modal de instalação; avisa quando é confiável e ninguém foi escolhido. */
function AgentsStep({
  agents,
  value,
  onChange,
  trusted,
}: {
  agents: AgentDTO[] | undefined;
  value: string[];
  onChange: (ids: string[]) => void;
  trusted: boolean;
}) {
  const { t } = useTranslation();
  if (!agents) return null;
  return (
    <section className="ay-step">
      <AgentPicker
        agents={agents}
        value={value}
        onChange={onChange}
        legend={t('connAgentsPickTitle')}
      />
      <small className="ay-hint-inline">{t('connAgentsPickHelp')}</small>
      {trusted && value.length === 0 && (
        <div className="ay-strip warn" role="note">
          <TriangleAlert size={14} aria-hidden="true" />{' '}
          <span>{t('connAgentsTrustedHint')}</span>
        </div>
      )}
    </section>
  );
}

/** Adicionar CLI em 3 passos: instalar (comando por SO + verificação ao vivo), credencial, opções. */
function AddCliModal({
  api,
  orgId,
  preset,
  agents,
  onSubmit,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  preset: CliPresetDTO;
  agents: AgentDTO[] | undefined;
  onSubmit: Submit;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  const { ref } = useReferenceAgent(api, orgId);
  const [os, setOs] = useState<Os>('macos');
  const hasFields = preset.envFields.length > 0;
  const [mode, setMode] = useState<'token' | 'login'>(
    preset.loginHint && !preset.envFields.some((f) => !f.optional)
      ? 'login'
      : 'token',
  );
  const [values, setValues] = useState<Record<string, string>>({});
  const [trusted, setTrusted] = useState(false);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useBinaryCheck(
    api,
    orgId,
    ref,
    preset.command,
    null,
  );
  const recheck = async () => {
    if (!ref) return;
    setCheck('checking');
    try {
      setCheck(await api.checkCliCommand(orgId, ref.id, preset.command));
    } catch {
      setCheck('unknown');
    }
  };
  const tokenMode = !preset.loginHint || (hasFields && mode === 'token');
  const missingRequired =
    tokenMode &&
    preset.envFields.some((f) => !f.optional && !values[f.name]?.trim());
  const submit = async () => {
    setBusy(true);
    const secrets = tokenMode ? filled(values) : {};
    const ok = await onSubmit(preset, {
      ...(Object.keys(secrets).length ? { secrets } : {}),
      trusted,
      ...(agentIds.length ? { agentIds } : {}),
    });
    if (ok) onClose();
    else setBusy(false);
  };
  const [step, setStep] = useState(0);
  const stepRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Avançar para as opções exige as credenciais obrigatórias preenchidas. */
  const go = (to: number) => {
    if (to >= 2 && missingRequired) return;
    setStep(to);
  };
  const wizSteps: WizardStep[] = [
    {
      name: t('connStep1Install'),
      title: t('connWizCliTitle_0'),
      help: t('connWizCliHelp_0'),
    },
    {
      name: t('connStep2Cred'),
      title: t('connWizCliTitle_1'),
      help: t('connWizCliHelp_1'),
    },
    {
      name: t('connStep3Options'),
      title: t('connWizCliTitle_2'),
      help: t('connWizCliHelp_2'),
    },
  ];
  const last = step === wizSteps.length - 1;
  const modalTitle = t('connTitleAddCli', { name: loc(preset.name) });
  return (
    <Modal
      title={modalTitle}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <ModalHead preset={preset} />
      <Wizard
        label={modalTitle}
        steps={wizSteps}
        step={step}
        countText={`${t('routineWizStepOf', { n: step + 1, total: wizSteps.length })} · ${wizSteps[step]?.name ?? ''}`}
        progressLabel={t('connWizSteps')}
        gotoLabel={(name) => t('routineWizGoto', { name })}
        onGoto={go}
        onSubmit={(e) => {
          e.preventDefault();
          if (last) void submit();
          else go(step + 1);
        }}
        stepRef={stepRef}
        scrollRef={scrollRef}
        blockedText={
          step === 1 && missingRequired ? t('connWizCredBlocked') : null
        }
        busy={busy}
        last={last}
        labels={{
          cancel: t('cancel'),
          back: t('connWizBack'),
          next: t('connWizNext'),
          submit: t('connAddCmd', { command: preset.command }),
        }}
        onCancel={onClose}
        onBack={() => go(step - 1)}
        onNext={() => go(step + 1)}
      >
        {step === 0 && (
          <div className="ay-stack-form">
            <section className="ay-step">
              <OsPicker value={os} onChange={setOs} />
              <CodeBox text={preset.install[os]} />
              <small className="ay-hint-inline">{t('connNeverRuns')}</small>
              <div className="ay-vrow">
                {ref ? (
                  <BinaryStatus state={check} refHandle={ref.handle} />
                ) : (
                  <small className="ay-hint-inline">{t('cliNoMachine')}</small>
                )}
                {(check === 'missing' || check === 'unknown') && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void recheck()}
                  >
                    {t('cliVerify')}
                  </Button>
                )}
              </div>
            </section>
          </div>
        )}
        {step === 1 && (
          <div className="ay-stack-form">
            <section className="ay-step">
              {preset.loginHint && hasFields && (
                <div
                  className="ay-opt3"
                  role="radiogroup"
                  aria-label={t('connCredHow')}
                >
                  <label className="ay-rd">
                    <input
                      type="radio"
                      name="cred-mode"
                      checked={mode === 'token'}
                      onChange={() => setMode('token')}
                    />
                    <span>
                      <b>{t('connCredToken')}</b>
                      <small>
                        {t('connCredTokenHelp', { command: preset.command })}
                      </small>
                    </span>
                  </label>
                  <label className="ay-rd">
                    <input
                      type="radio"
                      name="cred-mode"
                      checked={mode === 'login'}
                      onChange={() => setMode('login')}
                    />
                    <span>
                      <b>{t('connCredLogin')}</b>
                      <small>{t('connCredLoginHelp')}</small>
                    </span>
                  </label>
                </div>
              )}
              {tokenMode &&
                preset.envFields.map((f) => (
                  <SecretInput
                    key={f.name}
                    field={f}
                    value={values[f.name] ?? ''}
                    onChange={(v) => setValues({ ...values, [f.name]: v })}
                  />
                ))}
              {!tokenMode && preset.loginHint && (
                <>
                  <small className="ay-hint-inline">
                    {t('connCredLoginRun')}
                  </small>
                  <CodeBox text={preset.loginHint} />
                </>
              )}
            </section>
          </div>
        )}
        {step === 2 && (
          <div className="ay-stack-form">
            <section className="ay-step">
              <TrustedSwitch
                checked={trusted}
                onChange={setTrusted}
                help={t('connTrustedCli', { command: preset.command })}
              />
              <AgentsStep
                agents={agents}
                value={agentIds}
                onChange={setAgentIds}
                trusted={trusted}
              />
              {preset.gitCredential && (
                <div className="ay-strip info" role="note">
                  <KeyRound size={14} aria-hidden="true" />{' '}
                  <span>
                    <b>{t('connGitStrip')}</b> {t('connGitStripBody')}
                  </span>
                </div>
              )}
            </section>
            <div className="ay-sect">
              <div className="k">{t('connFixedByCatalog')}</div>
              <FixedField
                label={t('connFixedCommand')}
                value={preset.command}
              />
            </div>
          </div>
        )}
      </Wizard>
    </Modal>
  );
}

/** Adicionar MCP do catálogo: campos fixos (cadeado), escolha OAuth/token (GitHub) ou chave opcional (Context7). */
/** Aviso do preset que precisa de algo antes de funcionar (app OAuth, login local, acesso restrito). */
function SetupNote({ preset }: { preset: ConnectorPresetDTO }) {
  const { t } = useTranslation();
  const loc = useLoc();
  if (!preset.setupNote || preset.setup === 'ready') return null;
  return (
    <div className="ay-strip info ay-setup-note" role="note">
      <Info size={14} aria-hidden="true" />
      <span className="sr-only">{t('connSetupTitle')}: </span>
      <span>{loc(preset.setupNote)}</span>
    </div>
  );
}

function AddMcpModal({
  preset,
  agents,
  onSubmit,
  onClose,
}: {
  preset: McpPresetDTO;
  agents: AgentDTO[] | undefined;
  onSubmit: Submit;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  const choice = !!preset.authOptions?.includes('token');
  const [auth, setAuth] = useState<'oauth' | 'token'>('oauth');
  const [values, setValues] = useState<Record<string, string>>({});
  const [trusted, setTrusted] = useState(false);
  const [agentIds, setAgentIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [client, setClient] = useState({ id: '', secret: '' });
  const name = loc(preset.name);
  const showFields = choice ? auth === 'token' : preset.secretFields.length > 0;
  /** App OAuth próprio só vale na autorização OAuth (não no token pessoal). */
  const needsClient = !!preset.oauthApp && !(choice && auth === 'token');
  const missingClient = needsClient && !client.id.trim();
  const missingRequired =
    missingClient ||
    (showFields &&
      preset.secretFields.some((f) => !f.optional && !values[f.name]?.trim()));
  const oauth = choice && auth === 'oauth';
  const label = oauth
    ? t('connAddOauth', { name })
    : choice
      ? t('connAddWithToken')
      : t('connActAdd');
  const submit = async () => {
    setBusy(true);
    const secrets = showFields ? filled(values) : {};
    const ok = await onSubmit(preset, {
      ...(choice ? { authMode: auth } : {}),
      ...(Object.keys(secrets).length ? { secrets } : {}),
      ...(needsClient
        ? {
            oauthClient: {
              clientId: client.id.trim(),
              ...(client.secret.trim()
                ? { clientSecret: client.secret.trim() }
                : {}),
            },
          }
        : {}),
      trusted,
      ...(agentIds.length ? { agentIds } : {}),
    });
    if (ok) onClose();
    else setBusy(false);
  };
  const [step, setStep] = useState(0);
  const stepRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Avançar para as opções exige as credenciais obrigatórias preenchidas. */
  const go = (to: number) => {
    if (to >= 1 && missingRequired) return;
    setStep(to);
  };
  const wizSteps: WizardStep[] = [
    {
      name: t('connWizStepAccess'),
      title: t('connWizMcpTitle_0'),
      help: t('connWizMcpHelp_0'),
    },
    {
      name: t('connStep3Options'),
      title: t('connWizMcpTitle_1'),
      help: t('connWizMcpHelp_1'),
    },
  ];
  const last = step === wizSteps.length - 1;
  const modalTitle = t('connTitleConnect', { name });
  return (
    <Modal
      title={modalTitle}
      onClose={onClose}
      size="wide"
      className="ay-modal-wizard"
    >
      <ModalHead preset={preset} />
      <Wizard
        label={modalTitle}
        steps={wizSteps}
        step={step}
        countText={`${t('routineWizStepOf', { n: step + 1, total: wizSteps.length })} · ${wizSteps[step]?.name ?? ''}`}
        progressLabel={t('connWizSteps')}
        gotoLabel={(name) => t('routineWizGoto', { name })}
        onGoto={go}
        onSubmit={(e) => {
          e.preventDefault();
          if (last) void submit();
          else go(step + 1);
        }}
        stepRef={stepRef}
        scrollRef={scrollRef}
        blockedText={
          step === 0 && missingRequired
            ? t(missingClient ? 'connOauthClientBlocked' : 'connWizCredBlocked')
            : null
        }
        busy={busy}
        last={last}
        labels={{
          cancel: t('cancel'),
          back: t('connWizBack'),
          next: t('connWizNext'),
          submit: label,
        }}
        onCancel={onClose}
        onBack={() => go(step - 1)}
        onNext={() => go(step + 1)}
      >
        {step === 0 && (
          <div className="ay-stack-form">
            <SetupNote preset={preset} />
            <div className="ay-sect">
              <div className="k">
                {t('connWillAdd')}{' '}
                <span className="hint">· {t('connFixedHint')}</span>
              </div>
              {fixedFields(preset, t)}
            </div>
            {preset.localLogin && (
              <div className="ay-sect">
                <div className="k">{t('connLocalLoginTitle')}</div>
                <p className="ay-hint-inline">{t('connLocalLoginHelp')}</p>
                <CodeBox text={preset.localLogin} />
              </div>
            )}
            {choice && (
              <section className="ay-step">
                <div className="sn">
                  <em>1</em>
                  {t('connAuthHow')}
                </div>
                <div
                  className="ay-opt3"
                  role="radiogroup"
                  aria-label={t('connAuthHow')}
                >
                  <label className="ay-rd">
                    <input
                      type="radio"
                      name="auth-mode"
                      checked={auth === 'oauth'}
                      onChange={() => setAuth('oauth')}
                    />
                    <span>
                      <b>{t('connAuthOauth', { name })}</b>
                      <small>{t('connAuthOauthHelp')}</small>
                    </span>
                  </label>
                  <label className="ay-rd">
                    <input
                      type="radio"
                      name="auth-mode"
                      checked={auth === 'token'}
                      onChange={() => setAuth('token')}
                    />
                    <span>
                      <b>{t('connAuthToken')}</b>
                      <small>{t('connAuthTokenHelp')}</small>
                    </span>
                  </label>
                </div>
              </section>
            )}
            {showFields &&
              preset.secretFields.map((f) => (
                <SecretInput
                  key={f.name}
                  field={f}
                  value={values[f.name] ?? ''}
                  onChange={(v) => setValues({ ...values, [f.name]: v })}
                />
              ))}
            {needsClient && (
              <div className="ay-sect ay-oauth-app">
                <div className="k">{t('connOauthAppTitle')}</div>
                <label className="ay-label">
                  <span>{t('connOauthClientId')}</span>
                  <input
                    className="ay-field mono"
                    autoComplete="off"
                    value={client.id}
                    onChange={(e) =>
                      setClient({ ...client, id: e.target.value })
                    }
                  />
                </label>
                <label className="ay-label">
                  <span>{t('connOauthClientSecret')}</span>
                  <input
                    className="ay-field"
                    type="password"
                    autoComplete="new-password"
                    value={client.secret}
                    onChange={(e) =>
                      setClient({ ...client, secret: e.target.value })
                    }
                  />
                </label>
                <p className="ay-hint-inline">{t('connOauthClientHelp')}</p>
              </div>
            )}
          </div>
        )}
        {step === 1 && (
          <div className="ay-stack-form">
            <section className="ay-step">
              <TrustedSwitch
                checked={trusted}
                onChange={setTrusted}
                help={t('connTrustedMcp')}
              />
              <AgentsStep
                agents={agents}
                value={agentIds}
                onChange={setAgentIds}
                trusted={trusted}
              />
            </section>
          </div>
        )}
      </Wizard>
    </Modal>
  );
}

/** Instala um preset e, em OAuth, chama o `connect` existente. 409 vira aviso e atualiza a galeria. */
function useInstall(api: ChatApi, orgId: string): Submit {
  const { t } = useTranslation();
  const loc = useLoc();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const connect = useConnect(api, orgId);
  return async (preset, input) => {
    try {
      const dto = await api.installConnector(orgId, preset.key, input);
      refresh();
      toast.push({
        tone: 'ok',
        text: t('connAdded', { name: loc(preset.name) }),
      });
      if (
        preset.kind === 'cli' &&
        (dto as CliToolDTO).availability === 'missing'
      )
        toast.push({
          tone: 'neutral',
          text: t('connAddedMissing', {
            name: loc(preset.name),
            command: preset.command,
          }),
        });
      if (preset.kind === 'mcp' && (dto as McpServerDTO).auth === 'oauth')
        await connect(dto.id);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'preset_already_installed') {
        toast.push({ tone: 'neutral', text: t('connAlreadyInstalled') });
        refresh();
      } else if (
        err instanceof ApiError &&
        err.status === 400 &&
        err.code === 'invalid_agent_ids'
      ) {
        toast.push({ tone: 'bad', text: t('connInstallAgentsInvalid') });
        refresh();
      } else toast.push({ tone: 'bad', text: t('connInstallFailed') });
      return false;
    }
  };
}

/* ------------------------------------------------------- painel instalado */

function Banner({
  preset,
  mcpAuth,
  state,
  canEdit,
  onConnect,
  connecting,
}: {
  preset: ConnectorPresetDTO;
  mcpAuth?: string | undefined;
  state: PresetState;
  canEdit: boolean;
  onConnect: () => void;
  connecting: boolean;
}) {
  const { t } = useTranslation();
  if (state.kind === 'none') return null;
  if (state.kind === 'ok' || state.kind === 'ready')
    return (
      <div className="ay-strip" role="status">
        <span className="ok">●</span>{' '}
        {state.kind === 'ready'
          ? t('connBannerReady')
          : preset.kind === 'cli'
            ? t('connBannerCliOk')
            : mcpAuth === 'oauth'
              ? t('connBannerOauthOk')
              : t('connBannerReady')}
      </div>
    );
  if (state.kind === 'notfound')
    return (
      <div className="ay-strip warn" role="note">
        <TriangleAlert size={14} aria-hidden="true" />{' '}
        {t('connBannerNotFound', {
          command: preset.kind === 'cli' ? preset.command : '',
        })}
      </div>
    );
  if (state.kind === 'pending')
    return (
      <div className="ay-strip info ay-strip-row" role="status">
        <span>{t('connBannerPending')}</span>
        {canEdit && (
          <Button
            variant="secondary"
            size="sm"
            loading={connecting}
            onClick={onConnect}
          >
            {t('mcpConnect')}
          </Button>
        )}
      </div>
    );
  return (
    <div
      className={`ay-strip ${state.kind === 'expired' ? 'warn' : 'info'} ay-strip-row`}
      role="note"
    >
      <span>
        {state.kind === 'expired'
          ? t('connBannerExpired')
          : t('connBannerDisconnected')}
      </span>
      {canEdit && (
        <Button
          variant="secondary"
          size="sm"
          loading={connecting}
          onClick={onConnect}
        >
          {state.kind === 'expired' ? t('mcpReconnect') : t('mcpConnect')}
        </Button>
      )}
    </div>
  );
}

/** Dono: um interruptor por agente para ligar/desligar o conector (GUI-39). */
function AgentLinks({
  api,
  orgId,
  kind,
  row,
  agents,
}: {
  api: ChatApi;
  orgId: string;
  kind: 'mcp' | 'cli';
  row: PresetRow;
  agents: AgentDTO[] | undefined;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  // biome-ignore lint/correctness/useExhaustiveDependencies: a lista nova dos agentes substitui o estado otimista
  useEffect(() => setPending({}), [agents]);
  const idsOf = (a: AgentDTO) =>
    kind === 'mcp' ? a.mcpServerIds : a.cliToolIds;
  const isOn = (a: AgentDTO) => pending[a.id] ?? idsOf(a).includes(row.id);
  const list = agents ?? [];
  const on = list.filter(isOn);
  const toggle = async (a: AgentDTO, next: boolean) => {
    setPending((p) => ({ ...p, [a.id]: next }));
    const rest = idsOf(a).filter((id) => id !== row.id);
    const ids = next ? [...rest, row.id] : rest;
    try {
      if (kind === 'mcp') await api.setAgentMcpServers(orgId, a.id, ids);
      else await api.setAgentCliTools(orgId, a.id, ids);
      toast.push({
        tone: 'ok',
        text: t(next ? 'connAgentLinked' : 'connAgentUnlinked', {
          agent: a.name,
          name: row.name,
        }),
      });
      refresh();
    } catch {
      setPending((p) => {
        const { [a.id]: _, ...keep } = p;
        return keep;
      });
      toast.push({ tone: 'bad', text: t('connAgentLinkFailed') });
    }
  };
  return (
    <div className="ay-sect" data-agent-links>
      <div className="k">
        {t('connUsedBy')} <span className="hint">· {on.length}</span>
      </div>
      {list.length ? (
        <>
          <p className="ay-hint-inline">
            {on.length ? t('connAgentsToggleHint') : t('connUsedByNone')}
          </p>
          <div className="ay-agpick ay-agtoggle">
            {list.map((a) => (
              <div
                className="agrow"
                key={a.id}
                {...(isOn(a) ? { 'data-testid': 'preset-agent' } : {})}
              >
                <AgentAvatar
                  config={avatarConfig(a.avatar)}
                  seed={a.id}
                  state="idle"
                  size={24}
                  label={a.name}
                />
                <span className="nm">{a.name}</span>
                <Switch
                  checked={isOn(a)}
                  label={t('connAgentToggle', { agent: a.name })}
                  onChange={(next) => void toggle(a, next)}
                />
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="ay-hint-inline">{t('connNoAgentsYet')}</p>
      )}
    </div>
  );
}

function AgentsUsing({ agents }: { agents: AgentDTO[] }) {
  const { t } = useTranslation();
  return (
    <div className="ay-sect">
      <div className="k">
        {t('connUsedBy')} <span className="hint">· {agents.length}</span>
      </div>
      {agents.length ? (
        <div className="ay-agpick">
          {agents.map((a) => (
            <div className="agrow" data-testid="preset-agent" key={a.id}>
              <AgentAvatar
                config={avatarConfig(a.avatar)}
                seed={a.id}
                state="idle"
                size={24}
                label={a.name}
              />
              <span>{a.name}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="ay-hint-inline">{t('connUsedByNone')}</p>
      )}
    </div>
  );
}

type Swap = { on: boolean; value: string };

/** Painel do preset instalado: fixos (cadeado), nome, segredos "•••• definido"/Trocar, confiável, agentes e Remover. */
function PresetPanel({
  api,
  orgId,
  preset,
  row,
  readOnly,
  agents,
  refAgent,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  preset: ConnectorPresetDTO;
  row: PresetRow;
  readOnly: boolean;
  agents: AgentDTO[] | undefined;
  refAgent: { id: string; handle: string } | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const connect = useConnect(api, orgId);
  const [base, setBase] = useState({ name: row.name, trusted: row.trusted });
  const [form, setForm] = useState(base);
  const [swaps, setSwaps] = useState<Record<string, Swap>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [nameTaken, setNameTaken] = useState(false);
  const nameEmpty = form.name.trim() === '';
  const [os, setOs] = useState<Os>('macos');
  const [check, setCheck] = useState<Check>(
    preset.kind === 'cli'
      ? ((row as CliToolDTO).availability ?? 'unknown')
      : 'idle',
  );
  const dirty =
    draftSig({
      form,
      swaps: filled(
        Object.fromEntries(Object.entries(swaps).map(([k, v]) => [k, v.value])),
      ),
    }) !== draftSig({ form: base, swaps: {} });
  const state = stateOf(
    withRow(
      {
        ...preset,
        installed: { id: row.id },
        ...(preset.kind === 'cli' &&
        (check === 'installed' || check === 'missing')
          ? { availability: check }
          : {}),
      } as ConnectorPresetDTO,
      row,
    ),
  );
  const mcpRow = preset.kind === 'mcp' ? (row as McpServerDTO) : null;
  const cliRow = preset.kind === 'cli' ? (row as CliToolDTO) : null;

  const savedNames = mcpRow ? mcpRow.secretNames : (cliRow?.envNames ?? []);
  const fields = (
    preset.kind === 'mcp' ? preset.secretFields : preset.envFields
  ).map((f) => ({
    f,
    set: savedNames.includes(
      preset.kind === 'mcp' ? (f.header ?? f.name) : f.name,
    ),
  }));
  const showFields =
    preset.kind === 'mcp'
      ? mcpRow?.auth === 'header'
      : fields.some((x) => x.set) || !preset.loginHint;
  const patchSwap = (name: string, over: Partial<Swap>) =>
    setSwaps((s) => ({
      ...s,
      [name]: { on: false, value: '', ...s[name], ...over },
    }));

  const verify = async () => {
    if (!refAgent || !cliRow) {
      toast.push({ tone: 'neutral', text: t('cliNoMachine') });
      return;
    }
    setCheck('checking');
    try {
      const checked = await api.checkCliTool(orgId, cliRow.id, refAgent.id);
      setCheck(checked.availability);
      refresh();
    } catch {
      setCheck('unknown');
    }
  };
  const save = async () => {
    setBusy(true);
    setNameTaken(false);
    const secrets = filled(
      Object.fromEntries(Object.entries(swaps).map(([k, v]) => [k, v.value])),
    );
    const patch: Record<string, unknown> = {};
    if (form.name.trim() !== base.name) patch.name = form.name.trim();
    if (form.trusted !== base.trusted) patch.trusted = form.trusted;
    if (Object.keys(secrets).length) {
      if (preset.kind === 'mcp') {
        const headers: Record<string, string> = {};
        const env: Record<string, string> = {};
        for (const f of preset.secretFields) {
          const v = secrets[f.name];
          if (v === undefined) continue;
          if (f.header) headers[f.header] = `${f.prefix ?? ''}${v}`;
          else env[f.name] = v;
        }
        if (Object.keys(headers).length) patch.headers = headers;
        if (Object.keys(env).length) patch.env = env;
      } else patch.env = secrets;
    }
    try {
      if (preset.kind === 'mcp')
        await api.updateMcpServer(orgId, row.id, patch);
      else await api.updateCliTool(orgId, row.id, patch);
      refresh();
      toast.push({ tone: 'ok', text: t('connSaved') });
      const next = { name: form.name.trim(), trusted: form.trusted };
      setBase(next);
      setForm(next);
      setSwaps({});
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken')
        setNameTaken(true);
      else toast.push({ tone: 'bad', text: t('connSaveFailed') });
    } finally {
      setBusy(false);
    }
  };
  const linked = linkedIdsOf(row, preset.kind, agents);
  const users = (agents ?? []).filter((a) =>
    linked
      ? linked.includes(a.id)
      : mcpRow
        ? a.mcpServerIds.includes(row.id)
        : a.cliToolIds.includes(row.id),
  );
  return (
    <EditPanel
      title={row.name}
      dirty={dirty}
      readOnly={readOnly}
      busy={busy}
      saveBlocked={nameEmpty}
      onSave={() => void save()}
      onDiscard={() => {
        setForm(base);
        setSwaps({});
        setNameTaken(false);
      }}
      onClose={onClose}
      after={
        preset.kind === 'cli' ? (
          <div className="ay-sect">
            <details className="ay-adv" open={state.kind === 'notfound'}>
              <summary>{t('connHowToInstall')}</summary>
              <OsPicker value={os} onChange={setOs} />
              <CodeBox text={preset.install[os]} />
              <small className="ay-hint-inline">{t('connNeverRuns')}</small>
            </details>
          </div>
        ) : undefined
      }
      danger={
        <div className="ay-danger-zone">
          <b>{t('connRemoveTitle', { name: row.name })}</b>
          <p>{t('connRemoveBody')}</p>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            {t('connRemove', { name: row.name })}
          </Button>
        </div>
      }
    >
      <div data-testid="connection-editor" className="ay-stack-form">
        <div className="ay-addhead">
          <Monogram preset={preset} large />
          <div>
            <b>{loc(preset.name)}</b> <KindTag kind={preset.kind} />
            <small>{loc(preset.description)}</small>
          </div>
        </div>
        <Banner
          preset={preset}
          mcpAuth={mcpRow?.auth}
          state={state}
          canEdit={!readOnly}
          connecting={connect.busyId === row.id}
          onConnect={() => void connect(row.id)}
        />
        <div className="ay-sect">
          <div className="k">{t('connFixedByCatalog')}</div>
          {fixedFields(preset, t)}
          <small className="ay-hint-inline">{t('connFixedNote')}</small>
        </div>
        <label className="ay-label">
          {t('connDisplayName')}
          <input
            className="ay-field"
            value={form.name}
            aria-invalid={nameTaken || nameEmpty || undefined}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <small className="ay-hint-inline">{t('connDisplayNameHint')}</small>
        {nameTaken && (
          <small className="ay-error" role="alert">
            {t('mcpErrNameTaken')}
          </small>
        )}
        {nameEmpty && (
          <small className="ay-error" role="alert">
            {t('errNameRequired')}
          </small>
        )}
        {preset.kind === 'cli' && (
          <div className="ay-sect">
            <div className="k">{t('connBinary')}</div>
            <div className="ay-vrow">
              <BinaryStatus state={check} refHandle={refAgent?.handle} />
              {!readOnly && (
                <Button variant="ghost" size="sm" onClick={() => void verify()}>
                  {t('cliVerify')}
                </Button>
              )}
            </div>
          </div>
        )}
        <div className="ay-sect">
          <div className="k">{t('connSecrets')}</div>
          {showFields ? (
            fields.map(({ f, set }) => {
              const swap = swaps[f.name];
              return set && !swap?.on ? (
                <div className="ay-label" key={f.name}>
                  <span>
                    {loc(f.label)} <span className="mono hint">{f.name}</span>
                  </span>
                  <div className="ay-secret">
                    <span className="ay-secret-set">{t('secretSet')}</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={t('secretSwapNamed', { name: f.name })}
                      onClick={() => patchSwap(f.name, { on: true })}
                    >
                      {t('secretSwap')}
                    </Button>
                  </div>
                  <WhereToGet field={f} />
                </div>
              ) : (
                <div key={f.name}>
                  <SecretInput
                    field={f}
                    value={swap?.value ?? ''}
                    onChange={(value) => patchSwap(f.name, { on: set, value })}
                  />
                  {set && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        patchSwap(f.name, { on: false, value: '' })
                      }
                    >
                      {t('secretCancelSwap')}
                    </Button>
                  )}
                </div>
              );
            })
          ) : mcpRow?.auth === 'oauth' ? (
            <div className="ay-strip" role="note">
              <LockKeyhole size={14} aria-hidden="true" /> {t('connUsesOauth')}
            </div>
          ) : cliRow && preset.kind === 'cli' && preset.loginHint ? (
            <div className="ay-strip" role="note">
              <KeyRound size={14} aria-hidden="true" />{' '}
              {t('connUsesLogin', { hint: preset.loginHint })}
            </div>
          ) : (
            <p className="ay-hint-inline">{t('connNoSecret')}</p>
          )}
        </div>
        <TrustedSwitch
          checked={form.trusted}
          onChange={(trusted) => setForm({ ...form, trusted })}
          help={
            preset.kind === 'cli'
              ? t('connTrustedCli', { command: preset.command })
              : t('connTrustedMcp')
          }
        />
        {preset.kind === 'cli' && preset.gitCredential && (
          <div className="ay-strip info" role="note">
            <KeyRound size={14} aria-hidden="true" /> {t('connGitBand')}
          </div>
        )}
        <TrustedUnlinkedStrip
          api={api}
          orgId={orgId}
          kind={preset.kind}
          row={row}
          readOnly={readOnly}
          agents={agents}
        />
        {readOnly ? (
          <AgentsUsing agents={users} />
        ) : (
          <AgentLinks
            api={api}
            orgId={orgId}
            kind={preset.kind}
            row={row}
            agents={agents}
          />
        )}
      </div>
      {confirm && (
        <Dialog
          title={t('connRemoveDialogTitle', { name: row.name })}
          message={t('connRemoveDialogBody')}
          confirmLabel={t('connRemoveConfirm')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            try {
              if (preset.kind === 'mcp')
                await api.deleteMcpServer(orgId, row.id);
              else await api.deleteCliTool(orgId, row.id);
              refresh();
              toast.push({
                tone: 'ok',
                text: t('connRemoved', { name: row.name }),
              });
              setConfirm(false);
              onClose();
            } catch {
              setConfirm(false);
              toast.push({ tone: 'bad', text: t('connRemoveFailed') });
            }
          }}
        />
      )}
    </EditPanel>
  );
}

/* ----------------------------------------------------------------- galeria */

function PresetCard({
  preset,
  isOwner,
  index,
  picked,
  busy,
  unlinked,
  onOpen,
  onAdd,
  onQuick,
  onConnect,
}: {
  preset: ConnectorPresetDTO;
  isOwner: boolean;
  index: number;
  picked: boolean;
  busy: boolean;
  /** Confiável, mas nenhum agente o usa. */
  unlinked: boolean;
  onOpen: () => void;
  onAdd: () => void;
  onQuick: () => void;
  onConnect: () => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  const state = stateOf(preset);
  const installed = state.kind !== 'none';
  const stop = (fn: () => void) => ({
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      fn();
    },
    onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
  });
  let action: ReactNode;
  if (!installed) {
    action = !isOwner ? (
      <span className="ay-hint-inline">{t('connOwnerAdds')}</span>
    ) : isQuick(preset) ? (
      <Button
        variant="primary"
        size="sm"
        loading={busy}
        aria-label={`${
          preset.kind === 'mcp' && preset.auth === 'oauth'
            ? t('connActConnect')
            : t('connActAdd')
        } ${loc(preset.name)}`}
        {...stop(onQuick)}
      >
        {preset.kind === 'mcp' && preset.auth === 'oauth'
          ? t('connActConnect')
          : t('connActAdd')}
      </Button>
    ) : (
      <Button
        variant="primary"
        size="sm"
        aria-label={`${t('connActAdd')} ${loc(preset.name)}`}
        {...stop(onAdd)}
      >
        {t('connActAdd')}
      </Button>
    );
  } else if (!isOwner) {
    action = (
      <Button variant="secondary" size="sm" {...stop(onOpen)}>
        {t('connActView')}
      </Button>
    );
  } else if (state.kind === 'expired' || state.kind === 'disconnected') {
    action = (
      <Button variant="primary" size="sm" loading={busy} {...stop(onConnect)}>
        {state.kind === 'expired' ? t('connActReconnect') : t('connActConnect')}
      </Button>
    );
  } else {
    action = (
      <Button variant="secondary" size="sm" {...stop(onOpen)}>
        {t('connActOpen')}
      </Button>
    );
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: cartão clicável com ação própria dentro
    <div
      role="listitem"
      data-testid="preset-card"
      data-key={preset.key}
      aria-label={loc(preset.name)}
      className={`ay-cat-card${installed ? ' click' : ''}${picked ? ' picked' : ''}`}
      style={{ animationDelay: `${Math.min(index, 8) * 25}ms` }}
      tabIndex={installed ? 0 : undefined}
      onClick={installed ? onOpen : undefined}
      onKeyDown={(e) => {
        if (!installed || e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <div className="top">
        <Monogram preset={preset} />
        <b>{loc(preset.name)}</b>
        <KindTag kind={preset.kind} />
      </div>
      <p>{loc(preset.description)}</p>
      {(preset.source === 'community' ||
        (!installed && preset.setup !== 'ready')) && (
        <div className="meta">
          {preset.source === 'community' && (
            <Tag tone="info" title={t('connSourceCommunityHelp')}>
              {t('connSourceCommunity')}
            </Tag>
          )}
          {!installed && preset.setup !== 'ready' && (
            <Tag tone="warn">{t('connNeedsSetup')}</Tag>
          )}
        </div>
      )}
      <div className="ft">
        {state.kind === 'none' ? (
          <Tag tone="accent">{t('connStateNotAdded')}</Tag>
        ) : (
          <Tag tone={state.tone}>
            <span aria-hidden="true">●</span> {t(state.label)}
          </Tag>
        )}
        {unlinked && <Tag tone="warn">{t('connNoAgentsTag')}</Tag>}
        {action}
      </div>
    </div>
  );
}

function GallerySkeleton() {
  const { t } = useTranslation();
  return (
    <div
      className="ay-cat-gal"
      role="status"
      aria-busy="true"
      aria-label={t('connCatalogLoading')}
    >
      {Array.from({ length: 6 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: cartões de skeleton estáticos
        <div className="ay-cat-skel" key={i} />
      ))}
    </div>
  );
}

/* ---------------------------------------------------- personalizados (abaixo) */

function NewCustomModal({
  api,
  orgId,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<'mcp' | 'cli'>('mcp');
  const lead = (
    <div className="ay-label ay-cus-kind">
      <span>{t('connColType')}</span>
      <SegmentedControl
        idPrefix="cus-kind"
        ariaLabel={t('connColType')}
        value={kind}
        onChange={(id) => setKind(id as 'mcp' | 'cli')}
        items={[
          { id: 'mcp', label: 'MCP' },
          { id: 'cli', label: 'CLI' },
        ]}
      />
    </div>
  );
  const title = t('connCustomModal');
  return kind === 'mcp' ? (
    <NewMcpModal
      key="mcp"
      api={api}
      orgId={orgId}
      onClose={onClose}
      title={title}
      lead={lead}
    />
  ) : (
    <NewCliModal
      key="cli"
      api={api}
      orgId={orgId}
      onClose={onClose}
      title={title}
      lead={lead}
    />
  );
}

/* ------------------------------------------------------------------ seção */

type Picked =
  | { type: 'preset'; key: string }
  | { type: 'mcp' | 'cli'; id: string }
  | null;

/**
 * Configurações → Conectores (wireframe 09): galeria "Disponíveis" (catálogo do servidor) e, abaixo, os
 * conectores personalizados (cadastro manual do 08). Presets instalados abrem no painel de edição.
 */
export function ConnectorsSection({
  api,
  orgId,
  isOwner = true,
  kind,
  onKind,
}: {
  api: ChatApi;
  orgId: string;
  isOwner?: boolean;
  kind?: 'mcp' | 'cli' | undefined;
  onKind?: (kind: ConnectorKind) => void;
}) {
  const { t } = useTranslation();
  const loc = useLoc();
  const install = useInstall(api, orgId);
  const connect = useConnect(api, orgId);
  const [filter, setFilter] = useState<ConnectorKind>(kind ?? 'all');
  useEffect(() => setFilter(kind ?? 'all'), [kind]);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<ConnectorCategory | 'all'>('all');
  const catRef = useRef<HTMLDivElement | null>(null);
  useWheelScrollX(catRef);
  const [picked, setPicked] = useState<Picked>(null);
  const [adding, setAdding] = useState<ConnectorPresetDTO | null>(null);
  const [custom, setCustom] = useState(false);
  const customOpener = useRef<Element | null>(null);
  const openCustom = () => {
    customOpener.current = document.activeElement;
    setCustom(true);
  };
  const wasCustom = useRef(false);
  useEffect(() => {
    if (wasCustom.current && !custom) {
      const el = customOpener.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus();
    }
    wasCustom.current = custom;
  }, [custom]);
  const [quickKey, setQuickKey] = useState<string | null>(null);
  const { agents, ref, settled } = useReferenceAgent(api, orgId);
  const catalog = useQuery({
    queryKey: connectorCatalogKey(orgId, ref?.id ?? null),
    queryFn: () => api.connectorCatalog(orgId, ref?.id),
    enabled: !!orgId && settled,
  });
  const servers = useQuery({
    queryKey: mcpServersKey(orgId),
    queryFn: () => api.mcpServers(orgId),
    enabled: !!orgId,
  });
  const tools = useQuery({
    queryKey: [...cliToolsKey(orgId), ref?.id ?? null],
    queryFn: () => api.cliTools(orgId, ref?.id),
    enabled: !!orgId && settled,
  });

  const pickKind = (k: ConnectorKind) => {
    setFilter(k);
    onKind?.(k);
  };
  const query = q.trim().toLowerCase();
  const matchesText = (p: ConnectorPresetDTO) =>
    (filter === 'all' || p.kind === filter) &&
    (!query ||
      `${loc(p.name)} ${loc(p.description)} ${p.kind === 'cli' ? p.command : ''} ${t(`connCat_${p.category}`)}`
        .toLowerCase()
        .includes(query));
  const matches = (p: ConnectorPresetDTO) =>
    matchesText(p) && (cat === 'all' || p.category === cat);
  /** Categorias com algum preset no tipo escolhido; a contagem respeita a busca. */
  const ofKind = (catalog.data ?? []).filter(
    (p) => filter === 'all' || p.kind === filter,
  );
  const textHits = (catalog.data ?? []).filter(matchesText);
  const catItems = CONNECTOR_CATEGORIES.filter(
    (c) => c === cat || ofKind.some((p) => p.category === c),
  ).map((c) => ({
    id: c,
    count: textHits.filter((p) => p.category === c).length,
  }));
  const rowOf = (p: ConnectorPresetDTO): PresetRow | undefined =>
    p.installed
      ? p.kind === 'mcp'
        ? servers.data?.find((s) => s.id === p.installed?.id)
        : tools.data?.find((c) => c.id === p.installed?.id)
      : undefined;
  const effective = (p: ConnectorPresetDTO) => withRow(p, rowOf(p));
  const shown = (catalog.data ?? []).filter(matches).map(effective);
  const groups = CONNECTOR_CATEGORIES.map((k) => ({
    k,
    list: shown.filter((p) => p.category === k),
  })).filter((g) => g.list.length);

  const pickedPreset =
    picked?.type === 'preset'
      ? catalog.data?.find((p) => p.key === picked.key)
      : undefined;
  const pickedRow = pickedPreset ? rowOf(pickedPreset) : undefined;

  const quick = async (p: ConnectorPresetDTO) => {
    setQuickKey(p.key);
    try {
      await install(p, { trusted: false });
    } finally {
      setQuickKey(null);
    }
  };
  const reconnect = async (p: ConnectorPresetDTO) => {
    if (!p.installed) return;
    setQuickKey(p.key);
    try {
      await connect(p.installed.id);
    } finally {
      setQuickKey(null);
    }
  };

  const users = (row: McpServerDTO | CliToolDTO, k: 'mcp' | 'cli') =>
    linkedIdsOf(row, k, agents)?.length ?? 0;
  type Custom =
    | { kind: 'mcp'; row: McpServerDTO }
    | { kind: 'cli'; row: CliToolDTO };
  const customs: Custom[] = [
    ...(filter === 'cli' ? [] : (servers.data ?? []))
      .filter((s) => !s.presetKey)
      .map((row) => ({ kind: 'mcp' as const, row })),
    ...(filter === 'mcp' ? [] : (tools.data ?? []))
      .filter((c) => !c.presetKey)
      .map((row) => ({ kind: 'cli' as const, row })),
  ];
  const customError = servers.isError || tools.isError;
  const customLoading = !customError && (!servers.data || !tools.data);
  const customAction = isOwner && !customError && !customLoading && (
    <Button variant="secondary" size="sm" className="own" onClick={openCustom}>
      <Plus size={14} aria-hidden="true" /> {t('connCustomNew')}
    </Button>
  );
  const pickedCustom =
    picked && picked.type !== 'preset'
      ? picked.type === 'mcp'
        ? ({
            kind: 'mcp',
            row: servers.data?.find((s) => s.id === picked.id),
          } as const)
        : ({
            kind: 'cli',
            row: tools.data?.find((c) => c.id === picked.id),
          } as const)
      : null;

  return (
    <section aria-labelledby="set-connectors">
      <SectionHeader
        id="set-connectors"
        title={t('settingsConnectors')}
        description={t('connIntro')}
      />
      {!isOwner && <OwnerStrip text={t('connOwnerOnly')} />}

      <GroupTitle>{t('connAvailable')}</GroupTitle>
      {catalog.isError ? (
        <ErrorBar
          text={t('connCatalogLoadFailed')}
          onRetry={() => void catalog.refetch()}
        />
      ) : !catalog.data ? (
        <GallerySkeleton />
      ) : (
        <>
          <div className="ay-cat-tools">
            <div className="ay-search">
              <Search size={16} aria-hidden="true" className="ay-search-ico" />
              <input
                className="ay-field"
                type="search"
                value={q}
                aria-label={t('connSearch')}
                placeholder={t('connSearchPlaceholder')}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <SegmentedControl
              idPrefix="conn-kind"
              ariaLabel={t('connKindLabel')}
              value={filter}
              onChange={(id) => pickKind(id as ConnectorKind)}
              items={[
                { id: 'all', label: t('connKindAll') },
                { id: 'mcp', label: t('connKindMcp') },
                { id: 'cli', label: t('connKindCli') },
              ]}
            />
          </div>
          {/* biome-ignore lint/a11y/useSemanticElements: filtros de categoria como botões alternáveis */}
          <div
            ref={catRef}
            className="ay-cat-filter"
            role="group"
            aria-label={t('connCategoryLabel')}
          >
            <button
              type="button"
              aria-pressed={cat === 'all'}
              onClick={() => setCat('all')}
            >
              {t('connCategoryAll')}
              <span className="n">{textHits.length}</span>
            </button>
            {catItems.map((c) => (
              <button
                type="button"
                key={c.id}
                aria-pressed={cat === c.id}
                onClick={() => setCat(c.id)}
              >
                {t(`connCat_${c.id}`)}
                <span className="n">{c.count}</span>
              </button>
            ))}
          </div>
          {groups.length ? (
            groups.map((g) => (
              <div key={g.k}>
                <GroupTitle count={g.list.length}>
                  {t(`connCat_${g.k}`)}
                </GroupTitle>
                {/* biome-ignore lint/a11y/useSemanticElements: grade de cartões com lista ARIA */}
                <div
                  className="ay-cat-gal"
                  role="list"
                  aria-label={t(`connCat_${g.k}`)}
                >
                  {g.list.map((p, i) => (
                    <PresetCard
                      key={p.key}
                      preset={p}
                      index={i}
                      isOwner={isOwner}
                      picked={picked?.type === 'preset' && picked.key === p.key}
                      busy={quickKey === p.key}
                      unlinked={(() => {
                        const r = rowOf(p);
                        return !!r && trustedUnlinked(r, p.kind, agents);
                      })()}
                      onOpen={() => setPicked({ type: 'preset', key: p.key })}
                      onAdd={() => setAdding(p)}
                      onQuick={() => void quick(p)}
                      onConnect={() => void reconnect(p)}
                    />
                  ))}
                </div>
              </div>
            ))
          ) : (
            <div className="ay-skills-empty" role="status">
              <div className="ay-skills-empty-ill" aria-hidden="true">
                <Search size={30} aria-hidden="true" />
              </div>
              <h4>{t('connNoResultsTitle')}</h4>
              <p>{t('connNoResultsBody', { q })}</p>
              {isOwner ? (
                <Button
                  onClick={openCustom}
                  aria-label={`${t('connCustomModal')} — ${t('connNoResultsTitle')}`}
                >
                  <Plus size={14} aria-hidden="true" /> {t('connCustomNew')}
                </Button>
              ) : (
                <p className="ay-panel-hint">{t('connNoResultsOwner')}</p>
              )}
            </div>
          )}
        </>
      )}

      <div className="ay-set-gt ay-cus-head">
        {t('connCustomTitle')}
        <span className="grow" />
        {customAction}
      </div>
      <p className="ay-hint-inline ay-cus-intro">{t('connCustomIntro')}</p>
      {customError ? (
        <ErrorBar
          text={t('connCustomLoadFailed')}
          onRetry={() => {
            void servers.refetch();
            void tools.refetch();
          }}
        />
      ) : customLoading ? (
        <ListSkeleton rows={2} />
      ) : customs.length === 0 ? (
        <ConnectionsEmpty
          icon={<Plus size={30} aria-hidden="true" />}
          title={t('connCustomEmptyTitle')}
          body={t('connCustomEmptyBody')}
          isOwner={isOwner}
          askOwner={t('connCustomEmptyOwner')}
          ownerAction={
            <Button onClick={openCustom} aria-label={t('connCustomModal')}>
              <Plus size={14} aria-hidden="true" /> {t('connCustomNew')}
            </Button>
          }
        />
      ) : (
        <SetTable
          label={t('connCustomTitle')}
          cols="minmax(0,2.4fr) minmax(0,1.2fr) minmax(0,1.1fr) 96px 14px"
          head={[
            t('connColName'),
            t('connColType'),
            t('mcpColState'),
            t('connColAgents'),
          ]}
        >
          {customs.map((c) => (
            <ListRow
              key={c.row.id}
              testId="connection-row"
              picked={picked?.type === c.kind && picked.id === c.row.id}
              onOpen={() => setPicked({ type: c.kind, id: c.row.id })}
            >
              {c.kind === 'mcp' ? (
                <NameCell
                  icon={<Plug size={16} aria-hidden="true" />}
                  title={c.row.name}
                  sub={`${c.row.transport} · ${
                    c.row.transport === 'http'
                      ? c.row.url
                      : [c.row.command, ...(c.row.args ?? [])].join(' ')
                  }`}
                />
              ) : (
                <NameCell
                  icon={<SquareTerminal size={16} aria-hidden="true" />}
                  title={
                    <>
                      {c.row.name} <code>{c.row.command}</code>
                    </>
                  }
                  sub={c.row.description}
                />
              )}
              <div className="cc2">
                <KindTag kind={c.kind} />
                {c.row.trusted && <Tag tone="ok">{t('mcpTrustedYes')}</Tag>}
                {trustedUnlinked(c.row, c.kind, agents) && (
                  <Tag tone="warn">{t('connNoAgentsTag')}</Tag>
                )}
              </div>
              <div className="cc3">
                {c.kind === 'mcp' ? (
                  c.row.transport === 'stdio' ? (
                    <Tag tone="accent">{t('mcpLocalProcess')}</Tag>
                  ) : c.row.auth === 'oauth' ? (
                    <>
                      {mcpStatusTag(c.row, t)}
                      {isOwner && c.row.oauthStatus !== 'connected' && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={connect.busyId === c.row.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void connect(c.row.id);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {c.row.oauthStatus === 'expired'
                            ? t('mcpReconnect')
                            : t('mcpConnect')}
                        </Button>
                      )}
                    </>
                  ) : (
                    <span className="dash">—</span>
                  )
                ) : c.row.availability === 'installed' ? (
                  <Tag tone="ok">{t('cliInstalled')}</Tag>
                ) : c.row.availability === 'missing' ? (
                  <Tag tone="danger">{t('cliMissing')}</Tag>
                ) : (
                  <Tag tone="info">{t('cliUnknown')}</Tag>
                )}
              </div>
              <AgentCount count={users(c.row, c.kind)} />
            </ListRow>
          ))}
        </SetTable>
      )}
      {filter !== 'cli' && <p className="ay-set-note">{t('mcpSecretsNote')}</p>}
      {filter !== 'mcp' && <p className="ay-set-note">{t('cliSecretsNote')}</p>}

      {adding?.kind === 'cli' && (
        <AddCliModal
          api={api}
          orgId={orgId}
          preset={adding}
          agents={agents}
          onSubmit={install}
          onClose={() => setAdding(null)}
        />
      )}
      {adding?.kind === 'mcp' && (
        <AddMcpModal
          preset={adding}
          agents={agents}
          onSubmit={install}
          onClose={() => setAdding(null)}
        />
      )}
      {custom && (
        <NewCustomModal
          api={api}
          orgId={orgId}
          onClose={() => setCustom(false)}
        />
      )}
      {pickedPreset && pickedRow && (
        <PresetPanel
          key={pickedPreset.key}
          api={api}
          orgId={orgId}
          preset={pickedPreset}
          row={pickedRow}
          readOnly={!isOwner}
          agents={agents}
          refAgent={ref}
          onClose={() => setPicked(null)}
        />
      )}
      {pickedCustom?.kind === 'mcp' && pickedCustom.row && (
        <McpEditor
          key={pickedCustom.row.id}
          api={api}
          orgId={orgId}
          server={pickedCustom.row}
          readOnly={!isOwner}
          onClose={() => setPicked(null)}
        />
      )}
      {pickedCustom?.kind === 'cli' && pickedCustom.row && (
        <CliEditor
          key={pickedCustom.row.id}
          api={api}
          orgId={orgId}
          tool={pickedCustom.row}
          readOnly={!isOwner}
          onClose={() => setPicked(null)}
        />
      )}
    </section>
  );
}
