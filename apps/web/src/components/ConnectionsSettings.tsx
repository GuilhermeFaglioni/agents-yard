import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, type ChatApi } from '../chat/api';
import type { CliAvailability, CliToolDTO, McpServerDTO } from '../chat/types';
import { cliToolsKey, mcpServersKey } from '../connections/cache';
import {
  buildCliBody,
  buildMcpBody,
  type CliDraft,
  type McpDraft,
  type SecretRow,
  validateCliDraft,
  validateMcpDraft,
} from '../connections/model';
import { agentsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Modal } from '../ui/Modal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import {
  draftSig,
  EditPanel,
  ErrorBar,
  ListRow,
  ListSkeleton,
  NameCell,
  OwnerStrip,
  SectionHeader,
  SetTable,
} from './settings/parts';

let rowSeq = 0;
const newRow = (over: Partial<SecretRow> = {}): SecretRow => ({
  id: `sr${++rowSeq}`,
  name: '',
  value: '',
  existing: false,
  swapping: false,
  ...over,
});
const savedRows = (names: string[]): SecretRow[] =>
  names.map((name) => newRow({ name, existing: true }));

function useRefresh(orgId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: mcpServersKey(orgId) });
    void qc.invalidateQueries({ queryKey: cliToolsKey(orgId) });
    void qc.invalidateQueries({ queryKey: agentsKey(orgId) });
  };
}

/** Só abre autorização http(s) devolvida pelo servidor, em outra aba e sem vínculo com esta. */
function openAuthorization(url: string): boolean {
  try {
    if (!['http:', 'https:'].includes(new URL(url).protocol)) return false;
  } catch {
    return false;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

/** Agente "de referência" para verificar binários: o primeiro com computador conectado. */
function useReferenceAgent(api: ChatApi, orgId: string) {
  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
    enabled: !!orgId,
  });
  const ref = agents.data?.find((a) => a.machineId);
  return {
    agents: agents.data,
    /** `false` só enquanto a primeira resposta não chegou (sucesso ou erro). */
    settled: !agents.isPending,
    ref: ref ? { id: ref.id, handle: ref.handle } : undefined,
  };
}

/* ---------------------------------------------------------------- segredos */

/** Lista de variáveis secretas: valores salvos aparecem como "•••• definido" + Trocar, nunca preenchidos. */
function SecretRows({
  rows,
  onChange,
  invalid,
}: {
  rows: SecretRow[];
  onChange: (rows: SecretRow[]) => void;
  invalid?: boolean | undefined;
}) {
  const { t } = useTranslation();
  const patch = (id: string, over: Partial<SecretRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...over } : r)));
  return (
    <div className="ay-secrets">
      {rows.map((r) => (
        <div className="ay-kv" key={r.id}>
          {r.existing ? (
            <code className="ay-kv-name">{r.name}</code>
          ) : (
            <input
              className="ay-field mono"
              aria-label={t('secretName')}
              placeholder="NOME"
              value={r.name}
              onChange={(e) => patch(r.id, { name: e.target.value })}
            />
          )}
          <div className="ay-secret">
            {r.existing && !r.swapping ? (
              <>
                <span className="ay-secret-set">{t('secretSet')}</span>
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={t('secretSwapNamed', { name: r.name })}
                  onClick={() => patch(r.id, { swapping: true })}
                >
                  {t('secretSwap')}
                </Button>
              </>
            ) : (
              <>
                <input
                  className="ay-field"
                  type="password"
                  autoComplete="new-password"
                  aria-label={t('secretValue')}
                  placeholder={t('secretValuePlaceholder')}
                  value={r.value}
                  onChange={(e) => patch(r.id, { value: e.target.value })}
                />
                {r.existing && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => patch(r.id, { swapping: false, value: '' })}
                  >
                    {t('secretCancelSwap')}
                  </Button>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            className="ay-icon-btn sm"
            aria-label={
              r.name.trim()
                ? t('secretRemoveNamed', { name: r.name.trim() })
                : t('secretRemove')
            }
            onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
          >
            ✕
          </button>
        </div>
      ))}
      <div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange([...rows, newRow()])}
        >{`＋ ${t('secretAdd')}`}</Button>
      </div>
      {invalid && (
        <small className="ay-error" role="alert">
          {t('secretErrName')} {t('secretErrValue')}
        </small>
      )}
      {rows.some((r) => r.existing) && (
        <small className="ay-hint-inline">{t('secretsKeepNote')}</small>
      )}
    </div>
  );
}

/** Interruptor "Confiável" com a explicação da política de aprovação. */
function TrustedSwitch({
  checked,
  onChange,
  help,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  help: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-swrow">
      <div>
        <span>{t('mcpTrusted')}</span>
        <small>{help}</small>
      </div>
      <Switch label={t('mcpTrusted')} checked={checked} onChange={onChange} />
    </div>
  );
}

/* --------------------------------------------------------------------- MCP */

const EMPTY_MCP: McpDraft = {
  name: '',
  transport: 'http',
  url: '',
  auth: 'none',
  trusted: false,
  headerName: 'Authorization',
  headerValue: '',
  headerSwap: false,
  command: '',
  args: '',
  env: [],
  clientId: '',
  clientSecret: '',
};
const quoteArg = (a: string) => (/\s/.test(a) ? `"${a}"` : a);
const draftFromMcp = (m: McpServerDTO): McpDraft => ({
  ...EMPTY_MCP,
  name: m.name,
  transport: m.transport,
  url: m.url ?? '',
  auth: m.auth,
  trusted: m.trusted,
  headerName:
    m.auth === 'header'
      ? (m.secretNames[0] ?? 'Authorization')
      : 'Authorization',
  command: m.command ?? '',
  args: (m.args ?? []).map(quoteArg).join(' '),
  env: m.transport === 'stdio' ? savedRows(m.secretNames) : [],
});

/** "Avançado" do OAuth (Client ID/Secret): botão + campos; fora do fieldset em somente leitura. */
function McpAdvanced({
  draft,
  onChange,
  readOnly = false,
}: {
  draft: McpDraft;
  onChange: (next: McpDraft) => void;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [advanced, setAdvanced] = useState(false);
  const set = (p: Partial<McpDraft>) => onChange({ ...draft, ...p });
  return (
    <div className="ay-stack-form">
      <button
        type="button"
        className="ay-disclosure"
        aria-expanded={advanced}
        onClick={() => setAdvanced(!advanced)}
      >
        <span aria-hidden="true">{advanced ? '▾' : '▸'}</span>{' '}
        {t('mcpAdvanced')}
      </button>
      {advanced && (
        <div className="ay-stack-form">
          <label className="ay-label">
            {t('mcpClientId')}
            <input
              className="ay-field mono"
              value={draft.clientId}
              readOnly={readOnly}
              onChange={(e) => set({ clientId: e.target.value })}
            />
          </label>
          <label className="ay-label">
            {t('mcpClientSecret')}
            <input
              className="ay-field"
              type="password"
              autoComplete="new-password"
              value={draft.clientSecret}
              readOnly={readOnly}
              onChange={(e) => set({ clientSecret: e.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}

function McpFields({
  draft,
  onChange,
  errors,
  nameTaken,
  editing,
  original,
  advancedOutside = false,
}: {
  advancedOutside?: boolean;
  draft: McpDraft;
  onChange: (next: McpDraft) => void;
  errors: ReturnType<typeof validateMcpDraft>;
  nameTaken: boolean;
  editing: boolean;
  original: McpServerDTO | null;
}) {
  const { t } = useTranslation();
  const set = (p: Partial<McpDraft>) => onChange({ ...draft, ...p });
  const headerSaved = !!original && original.auth === 'header';
  const keepingHeader = editing && headerSaved && !draft.headerSwap;
  return (
    <div className="ay-stack-form">
      <label className="ay-label">
        {t('mcpName')}
        <input
          className="ay-field"
          placeholder={t('mcpNamePlaceholder')}
          value={draft.name}
          aria-invalid={errors.name || nameTaken || undefined}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      <small className="ay-hint-inline">{t('mcpNameHint')}</small>
      {errors.name && (
        <small className="ay-error" role="alert">
          {t('mcpErrName')}
        </small>
      )}
      {nameTaken && !errors.name && (
        <small className="ay-error" role="alert">
          {t('mcpErrNameTaken')}
        </small>
      )}
      <div className="ay-label">
        <span>{t('mcpType')}</span>
        <SegmentedControl
          idPrefix="mcp-type"
          ariaLabel={t('mcpType')}
          value={draft.transport}
          onChange={(id) => set({ transport: id as McpDraft['transport'] })}
          items={[
            { id: 'http', label: t('mcpTypeHttp') },
            { id: 'stdio', label: t('mcpTypeStdio') },
          ]}
        />
      </div>
      {draft.transport === 'http' ? (
        <>
          <label className="ay-label">
            {t('mcpUrl')}
            <input
              className="ay-field mono"
              placeholder="https://…/mcp"
              inputMode="url"
              value={draft.url}
              aria-invalid={errors.url || undefined}
              onChange={(e) => set({ url: e.target.value })}
            />
          </label>
          {errors.url && (
            <small className="ay-error" role="alert">
              {t('mcpErrUrl')}
            </small>
          )}
          <div className="ay-label">
            <span>{t('mcpAuth')}</span>
            <SegmentedControl
              idPrefix="mcp-auth"
              ariaLabel={t('mcpAuth')}
              value={draft.auth}
              onChange={(id) => set({ auth: id as McpDraft['auth'] })}
              items={[
                { id: 'none', label: t('mcpAuthNone') },
                { id: 'header', label: t('mcpAuthHeader') },
                { id: 'oauth', label: t('mcpAuthOauth') },
              ]}
            />
          </div>
          {draft.auth === 'header' && (
            <div className="ay-stack-form">
              <label className="ay-label">
                {t('mcpHeaderName')}
                <input
                  className="ay-field mono"
                  value={draft.headerName}
                  readOnly={keepingHeader}
                  aria-invalid={errors.headerName || undefined}
                  onChange={(e) => set({ headerName: e.target.value })}
                />
              </label>
              <div className="ay-label">
                <span>{t('mcpHeaderValue')}</span>
                {keepingHeader ? (
                  <div className="ay-secret">
                    <span className="ay-secret-set">{t('secretSet')}</span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => set({ headerSwap: true })}
                    >
                      {t('secretSwap')}
                    </Button>
                  </div>
                ) : (
                  <div className="ay-secret">
                    <input
                      className="ay-field"
                      type="password"
                      autoComplete="new-password"
                      aria-label={t('mcpHeaderValue')}
                      placeholder="Bearer …"
                      value={draft.headerValue}
                      aria-invalid={errors.header || undefined}
                      onChange={(e) => set({ headerValue: e.target.value })}
                    />
                    {editing && headerSaved && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          set({
                            headerSwap: false,
                            headerValue: '',
                            headerName:
                              original?.secretNames[0] ?? 'Authorization',
                          })
                        }
                      >
                        {t('secretCancelSwap')}
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {errors.header && (
                <small className="ay-error" role="alert">
                  {t('mcpErrHeader')}
                </small>
              )}
              {errors.headerName && (
                <small className="ay-error" role="alert">
                  {t('mcpErrHeaderName')}
                </small>
              )}
            </div>
          )}
          {draft.auth === 'oauth' && (
            <div className="ay-stack-form">
              <div className="ay-strip info" role="note">
                🔐 {t('mcpOauthInfo')}
              </div>
              {!advancedOutside && (
                <McpAdvanced draft={draft} onChange={onChange} />
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <label className="ay-label">
            {t('mcpCommand')}
            <input
              className="ay-field mono"
              placeholder="npx"
              value={draft.command}
              aria-invalid={errors.command || undefined}
              onChange={(e) => set({ command: e.target.value })}
            />
          </label>
          {errors.command && (
            <small className="ay-error" role="alert">
              {t('mcpErrCommand')}
            </small>
          )}
          <label className="ay-label">
            {t('mcpArgs')}
            <input
              className="ay-field mono"
              placeholder="-y @modelcontextprotocol/server-filesystem ./workspace"
              value={draft.args}
              onChange={(e) => set({ args: e.target.value })}
            />
          </label>
          <div className="ay-label">
            <span>{t('mcpEnvTitle')}</span>
            <SecretRows
              rows={draft.env}
              invalid={errors.env}
              onChange={(env) => set({ env })}
            />
          </div>
        </>
      )}
      <TrustedSwitch
        checked={draft.trusted}
        onChange={(trusted) => set({ trusted })}
        help={t('mcpTrustedHelp')}
      />
    </div>
  );
}

const mcpStatusTag = (m: McpServerDTO, t: (k: string) => string) => {
  if (m.auth !== 'oauth') return null;
  switch (m.oauthStatus) {
    case 'connected':
      return (
        <Tag tone="ok">
          <span aria-hidden="true">●</span> {t('mcpStatusConnected')}
        </Tag>
      );
    case 'expired':
      return (
        <Tag tone="warn">
          <span aria-hidden="true">●</span> {t('mcpStatusExpired')}
        </Tag>
      );
    case 'pending':
      return (
        <Tag tone="info">
          <span aria-hidden="true">●</span> {t('mcpStatusPending')}
        </Tag>
      );
    default:
      return (
        <Tag tone="accent">
          <span aria-hidden="true">●</span> {t('mcpStatusDisconnected')}
        </Tag>
      );
  }
};

/** Inicia o OAuth e abre a autorização do provedor; avisa em toast se o servidor não conseguir. */
function useConnect(api: ChatApi, orgId: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const inflight = useRef(new Set<string>());
  const [busyId, setBusyId] = useState<string | null>(null);
  const connect = async (id: string) => {
    if (inflight.current.has(id)) return;
    inflight.current.add(id);
    setBusyId(id);
    try {
      const { authorizationUrl } = await api.connectMcpServer(orgId, id);
      if (!openAuthorization(authorizationUrl)) throw new Error('bad url');
      toast.push({ tone: 'neutral', text: t('mcpConnectOpened') });
      refresh();
    } catch {
      toast.push({ tone: 'bad', text: t('mcpConnectFailed') });
    } finally {
      inflight.current.delete(id);
      setBusyId((cur) => (cur === id ? null : cur));
    }
  };
  return Object.assign(connect, { busyId });
}

/** Modal "Novo MCP": com OAuth o botão vira "Criar e conectar" e abre a autorização. */
export function NewMcpModal({
  api,
  orgId,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const connect = useConnect(api, orgId);
  const [draft, setDraft] = useState<McpDraft>(EMPTY_MCP);
  const [errors, setErrors] = useState<ReturnType<typeof validateMcpDraft>>({});
  const [nameTaken, setNameTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const oauth = draft.transport === 'http' && draft.auth === 'oauth';
  const submit = async () => {
    const e = validateMcpDraft(draft, { editing: false, headerSet: false });
    setErrors(e);
    setNameTaken(false);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const created = await api.createMcpServer(
        orgId,
        buildMcpBody(draft, { editing: false, original: null }),
      );
      refresh();
      toast.push({ tone: 'ok', text: t('mcpCreated', { name: created.name }) });
      onClose();
      if (oauth) await connect(created.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken')
        setNameTaken(true);
      else toast.push({ tone: 'bad', text: t('mcpSaveFailed') });
      setBusy(false);
    }
  };
  return (
    <Modal title={t('mcpNewTitle')} onClose={onClose} size="wide">
      <McpFields
        draft={draft}
        onChange={setDraft}
        errors={errors}
        nameTaken={nameTaken}
        editing={false}
        original={null}
      />
      <div className="ay-modal-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button variant="primary" loading={busy} onClick={() => void submit()}>
          {oauth ? t('mcpCreateConnect') : t('mcpCreate')}
        </Button>
      </div>
    </Modal>
  );
}

/** Banner de status OAuth no painel: conectado, expirado (âmbar) ou ainda sem autorização. */
function OauthBanner({
  server,
  onConnect,
  canEdit,
  connecting = false,
}: {
  server: McpServerDTO;
  onConnect: () => void;
  canEdit: boolean;
  connecting?: boolean;
}) {
  const { t } = useTranslation();
  if (server.auth !== 'oauth') return null;
  const s = server.oauthStatus;
  if (s === 'connected')
    return (
      <div className="ay-strip" role="status">
        <span className="ok">●</span> {t('mcpConnectedBanner')}
      </div>
    );
  const expired = s === 'expired';
  const text = expired
    ? t('mcpExpiredBanner')
    : s === 'pending'
      ? t('mcpPendingBanner')
      : t('mcpDisconnectedBanner');
  return (
    <div
      className={`ay-strip ${expired ? 'warn' : 'info'} ay-strip-row`}
      role="note"
    >
      <span>{text}</span>
      {canEdit && (
        <Button
          variant="secondary"
          size="sm"
          loading={connecting}
          onClick={onConnect}
        >
          {expired ? t('mcpReconnect') : t('mcpConnect')}
        </Button>
      )}
    </div>
  );
}

/** Painel de edição do MCP (editar = painel): formulário, status OAuth e zona de perigo. */
function McpEditor({
  api,
  orgId,
  server,
  readOnly,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  server: McpServerDTO;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const connect = useConnect(api, orgId);
  const [base, setBase] = useState<McpDraft>(() => draftFromMcp(server));
  const [draft, setDraft] = useState<McpDraft>(base);
  const dirty = draftSig(draft) !== draftSig(base);
  const [errors, setErrors] = useState<ReturnType<typeof validateMcpDraft>>({});
  const [nameTaken, setNameTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const save = async () => {
    const e = validateMcpDraft(draft, {
      editing: true,
      headerSet: server.auth === 'header',
      originalNames: server.transport === 'stdio' ? server.secretNames : [],
    });
    setErrors(e);
    setNameTaken(false);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const saved = await api.updateMcpServer(
        orgId,
        server.id,
        buildMcpBody(draft, { editing: true, original: server }),
      );
      refresh();
      toast.push({ tone: 'ok', text: t('mcpSaved') });
      const fresh = draftFromMcp(saved);
      setBase(fresh);
      setDraft(fresh);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken')
        setNameTaken(true);
      else toast.push({ tone: 'bad', text: t('mcpSaveFailed') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <EditPanel
      title={server.name}
      dirty={dirty}
      readOnly={readOnly}
      busy={busy}
      after={
        readOnly && draft.transport === 'http' && draft.auth === 'oauth' ? (
          <McpAdvanced draft={draft} onChange={setDraft} readOnly />
        ) : undefined
      }
      onSave={() => void save()}
      onDiscard={() => {
        setDraft(base);
        setErrors({});
      }}
      onClose={onClose}
      danger={
        <div className="ay-danger-zone">
          <b>{t('mcpDangerTitle')}</b>
          <p>{t('mcpDangerBody')}</p>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            {t('mcpDelete', { name: server.name })}
          </Button>
        </div>
      }
    >
      <div data-testid="connection-editor">
        <OauthBanner
          server={server}
          canEdit={!readOnly}
          connecting={connect.busyId === server.id}
          onConnect={() => void connect(server.id)}
        />
        <McpFields
          draft={draft}
          onChange={setDraft}
          errors={errors}
          nameTaken={nameTaken}
          editing
          original={server}
          advancedOutside={readOnly}
        />
      </div>
      {confirm && (
        <Dialog
          title={t('mcpDeleteTitle', { name: server.name })}
          message={t('mcpDeleteBody')}
          confirmLabel={t('mcpDeleteConfirm')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            try {
              await api.deleteMcpServer(orgId, server.id);
              refresh();
              toast.push({ tone: 'ok', text: t('mcpDeleted') });
              setConfirm(false);
              onClose();
            } catch {
              setConfirm(false);
              toast.push({ tone: 'bad', text: t('mcpSaveFailed') });
            }
          }}
        />
      )}
    </EditPanel>
  );
}

function ConnectionsEmpty({
  icon,
  title,
  body,
  ownerAction,
  askOwner,
  isOwner,
}: {
  icon: string;
  title: string;
  body: string;
  ownerAction: React.ReactNode;
  askOwner: string;
  isOwner: boolean;
}) {
  return (
    <div className="ay-skills-empty" data-testid="connections-empty">
      <div className="ay-skills-empty-ill" aria-hidden="true">
        {icon}
      </div>
      <h4>{title}</h4>
      <p>{body}</p>
      {isOwner ? ownerAction : <p className="ay-panel-hint">{askOwner}</p>}
    </div>
  );
}

/** Número de agentes + rótulo (visível só no celular, onde a tabela vira cartão). */
function AgentCount({ count }: { count: number }) {
  const { t } = useTranslation();
  return <div className="cc4">{t('connAgentCount', { count })}</div>;
}

/** Configurações → MCPs: tabela, "＋ Novo MCP" em modal e edição em painel sobreposto. */
export function McpSection({
  api,
  orgId,
  isOwner = true,
}: {
  api: ChatApi;
  orgId: string;
  isOwner?: boolean;
}) {
  const { t } = useTranslation();
  const connect = useConnect(api, orgId);
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const servers = useQuery({
    queryKey: mcpServersKey(orgId),
    queryFn: () => api.mcpServers(orgId),
    enabled: !!orgId,
  });
  const { agents } = useReferenceAgent(api, orgId);
  const current = servers.data?.find((s) => s.id === picked);
  const users = (id: string) =>
    (agents ?? []).filter((a) => a.mcpServerIds.includes(id)).length;
  const showAction = isOwner && !servers.isError && !!servers.data?.length;
  return (
    <section aria-labelledby="set-mcps">
      <SectionHeader
        id="set-mcps"
        title={t('settingsMcps')}
        description={t('mcpIntro')}
        action={
          showAction && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              {`＋ ${t('mcpNew')}`}
            </Button>
          )
        }
      />
      {!isOwner && <OwnerStrip text={t('mcpOwnerOnly')} />}
      {servers.isError ? (
        <ErrorBar
          text={t('mcpLoadFailed')}
          onRetry={() => void servers.refetch()}
        />
      ) : !servers.data ? (
        <ListSkeleton />
      ) : servers.data.length === 0 ? (
        <ConnectionsEmpty
          icon="🔌"
          title={t('mcpEmptyTitle')}
          body={t('mcpEmptyBody')}
          isOwner={isOwner}
          askOwner={t('mcpEmptyOwner')}
          ownerAction={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {`＋ ${t('mcpNew')}`}
            </Button>
          }
        />
      ) : (
        <>
          <SetTable
            label={t('settingsMcps')}
            cols="minmax(0,2fr) minmax(0,1.3fr) minmax(0,1.3fr) 96px 14px"
            head={[
              t('mcpColName'),
              t('mcpColAuth'),
              t('mcpColState'),
              t('connColAgents'),
            ]}
          >
            {servers.data.map((s) => {
              const bad = s.auth === 'oauth' && s.oauthStatus !== 'connected';
              return (
                <ListRow
                  key={s.id}
                  testId="connection-row"
                  picked={s.id === picked}
                  onOpen={() => setPicked(s.id)}
                >
                  <NameCell
                    icon="🔌"
                    title={s.name}
                    sub={`${s.transport} · ${
                      s.transport === 'http'
                        ? s.url
                        : [s.command, ...(s.args ?? [])].join(' ')
                    }`}
                  />
                  <div className="cc2">
                    {s.transport === 'http' ? (
                      <Tag tone="accent">{t(`mcpAuthLabel_${s.auth}`)}</Tag>
                    ) : (
                      <span className="dash">—</span>
                    )}
                    {s.trusted && <Tag tone="ok">{t('mcpTrustedYes')}</Tag>}
                  </div>
                  <div className="cc3">
                    {s.transport === 'stdio' ? (
                      <Tag tone="accent">{t('mcpLocalProcess')}</Tag>
                    ) : s.auth !== 'oauth' ? (
                      <span className="dash">—</span>
                    ) : (
                      mcpStatusTag(s, t)
                    )}
                    {isOwner && bad && (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={connect.busyId === s.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void connect(s.id);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {s.oauthStatus === 'expired'
                          ? t('mcpReconnect')
                          : t('mcpConnect')}
                      </Button>
                    )}
                  </div>
                  <AgentCount count={users(s.id)} />
                </ListRow>
              );
            })}
          </SetTable>
          <p className="ay-set-note">{t('mcpSecretsNote')}</p>
        </>
      )}
      {creating && (
        <NewMcpModal
          api={api}
          orgId={orgId}
          onClose={() => setCreating(false)}
        />
      )}
      {current && (
        <McpEditor
          key={current.id}
          api={api}
          orgId={orgId}
          server={current}
          readOnly={!isOwner}
          onClose={() => setPicked(null)}
        />
      )}
    </section>
  );
}

/* --------------------------------------------------------------------- CLI */

const EMPTY_CLI: CliDraft = {
  name: '',
  command: '',
  description: '',
  trusted: false,
  env: [],
};
const draftFromCli = (c: CliToolDTO): CliDraft => ({
  name: c.name,
  command: c.command,
  description: c.description,
  trusted: c.trusted,
  env: savedRows(c.envNames),
});

type Check = CliAvailability | 'checking' | 'idle';

/**
 * Verifica o binário enquanto a pessoa digita (comando ainda não salvo), no computador do agente de
 * referência. Nunca bloqueia o cadastro: ausente só avisa.
 */
function useBinaryCheck(
  api: ChatApi,
  orgId: string,
  ref: { id: string } | undefined,
  command: string,
  saved: { command: string; availability: CliAvailability } | null,
): [Check, React.Dispatch<React.SetStateAction<Check>>] {
  const cmd = command.trim();
  const savedCommand = saved?.command;
  const savedAvailability = saved?.availability;
  const [state, setState] = useState<Check>(savedAvailability ?? 'idle');
  const refId = ref?.id;
  useEffect(() => {
    if (savedCommand !== undefined && cmd === savedCommand) {
      setState(savedAvailability ?? 'unknown');
      return;
    }
    if (!refId || !/^[A-Za-z0-9_.+-]+$/.test(cmd)) {
      setState('idle');
      return;
    }
    setState('checking');
    let alive = true;
    const timer = setTimeout(() => {
      api
        .checkCliCommand(orgId, refId, cmd)
        .then((a) => alive && setState(a))
        .catch(() => alive && setState('unknown'));
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, orgId, refId, cmd, savedCommand, savedAvailability]);
  return [state, setState];
}

function BinaryStatus({
  state,
  refHandle,
}: {
  state: Check;
  refHandle?: string | undefined;
}) {
  const { t } = useTranslation();
  if (state === 'idle') return null;
  return (
    <span className="ay-vstat" aria-live="polite">
      {state === 'checking' ? (
        <small className="ay-hint-inline">{t('cliChecking')}</small>
      ) : state === 'installed' ? (
        <Tag tone="ok">{t('cliInstalled')}</Tag>
      ) : state === 'missing' ? (
        <>
          <Tag tone="danger">{t('cliMissing')}</Tag>
          <small className="ay-hint-inline">{t('cliMissingHint')}</small>
        </>
      ) : (
        <Tag tone="accent">{t('cliUnknown')}</Tag>
      )}
      {refHandle && state !== 'checking' && (
        <small className="ay-hint-inline">
          {t('cliVerifyOn', { handle: refHandle })}
        </small>
      )}
    </span>
  );
}

function CliFields({
  draft,
  onChange,
  errors,
  nameTaken,
  status,
}: {
  draft: CliDraft;
  onChange: (next: CliDraft) => void;
  errors: ReturnType<typeof validateCliDraft>;
  nameTaken: boolean;
  status: React.ReactNode;
}) {
  const { t } = useTranslation();
  const set = (p: Partial<CliDraft>) => onChange({ ...draft, ...p });
  const shown = draft.command.trim() || 'gh';
  return (
    <div className="ay-stack-form">
      <label className="ay-label">
        {t('cliName')}
        <input
          className="ay-field"
          placeholder={t('cliNamePlaceholder')}
          value={draft.name}
          aria-invalid={errors.name || nameTaken || undefined}
          onChange={(e) => set({ name: e.target.value })}
        />
      </label>
      {errors.name && (
        <small className="ay-error" role="alert">
          {t('cliErrName')}
        </small>
      )}
      {nameTaken && (
        <small className="ay-error" role="alert">
          {t('cliErrNameTaken')}
        </small>
      )}
      <label className="ay-label">
        {t('cliCommand')}
        <input
          className="ay-field mono"
          placeholder="gh"
          autoCapitalize="none"
          spellCheck={false}
          value={draft.command}
          aria-invalid={errors.command || undefined}
          onChange={(e) => set({ command: e.target.value })}
        />
      </label>
      {status}
      <small className="ay-hint-inline">{t('cliCommandHint')}</small>
      {errors.command && (
        <small className="ay-error" role="alert">
          {t('cliErrCommand')}
        </small>
      )}
      <label className="ay-label">
        {t('cliDescription')}
        <textarea
          className="ay-field"
          rows={2}
          placeholder={t('cliDescriptionPlaceholder')}
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </label>
      <small className="ay-hint-inline">
        {t('cliDescriptionHint', { command: shown })}
      </small>
      <div className="ay-label">
        <span>{t('cliVarsTitle')}</span>
        <SecretRows
          rows={draft.env}
          invalid={errors.env}
          onChange={(env) => set({ env })}
        />
        <small className="ay-hint-inline">{t('cliSecretsNote')}</small>
      </div>
      <TrustedSwitch
        checked={draft.trusted}
        onChange={(trusted) => set({ trusted })}
        help={t('cliTrustedHelp', { command: shown })}
      />
    </div>
  );
}

/** Modal "Nova CLI": verifica o binário ao digitar, mas permite criar mesmo se ausente. */
export function NewCliModal({
  api,
  orgId,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const { ref } = useReferenceAgent(api, orgId);
  const [draft, setDraft] = useState<CliDraft>(EMPTY_CLI);
  const [errors, setErrors] = useState<ReturnType<typeof validateCliDraft>>({});
  const [nameTaken, setNameTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [check] = useBinaryCheck(api, orgId, ref, draft.command, null);
  const submit = async () => {
    const e = validateCliDraft(draft);
    setErrors(e);
    setNameTaken(false);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const created = await api.createCliTool(
        orgId,
        buildCliBody(draft, { original: null }),
      );
      refresh();
      toast.push({ tone: 'ok', text: t('cliCreated', { name: created.name }) });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken')
        setNameTaken(true);
      else toast.push({ tone: 'bad', text: t('cliSaveFailed') });
      setBusy(false);
    }
  };
  return (
    <Modal title={t('cliNewTitle')} onClose={onClose} size="wide">
      <CliFields
        draft={draft}
        onChange={setDraft}
        errors={errors}
        nameTaken={nameTaken}
        status={<BinaryStatus state={check} refHandle={ref?.handle} />}
      />
      <div className="ay-modal-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button variant="primary" loading={busy} onClick={() => void submit()}>
          {t('cliCreate')}
        </Button>
      </div>
    </Modal>
  );
}

function CliEditor({
  api,
  orgId,
  tool,
  readOnly,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  tool: CliToolDTO;
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const { ref } = useReferenceAgent(api, orgId);
  const [base, setBase] = useState<CliDraft>(() => draftFromCli(tool));
  const [draft, setDraft] = useState<CliDraft>(base);
  const dirty = draftSig(draft) !== draftSig(base);
  const [errors, setErrors] = useState<ReturnType<typeof validateCliDraft>>({});
  const [nameTaken, setNameTaken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [check, setCheck] = useBinaryCheck(api, orgId, ref, draft.command, {
    command: tool.command,
    availability: tool.availability,
  });
  const verify = async () => {
    if (!ref) {
      toast.push({ tone: 'neutral', text: t('cliNoMachine') });
      return;
    }
    setCheck('checking');
    try {
      const checked = await api.checkCliTool(orgId, tool.id, ref.id);
      setCheck(checked.availability);
      refresh();
    } catch {
      setCheck('unknown');
    }
  };
  const save = async () => {
    const e = validateCliDraft(draft, tool.envNames);
    setErrors(e);
    setNameTaken(false);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const body = buildCliBody(draft, { original: tool });
      const saved = await api.updateCliTool(orgId, tool.id, body);
      refresh();
      toast.push({ tone: 'ok', text: t('cliSaved') });
      const fresh = draftFromCli(saved);
      setBase(fresh);
      setDraft(fresh);
      if (body.command !== tool.command && ref)
        void api.checkCliTool(orgId, tool.id, ref.id).then(refresh, () => {});
    } catch (err) {
      if (err instanceof ApiError && err.code === 'name_taken')
        setNameTaken(true);
      else toast.push({ tone: 'bad', text: t('cliSaveFailed') });
    } finally {
      setBusy(false);
    }
  };
  return (
    <EditPanel
      title={tool.name}
      dirty={dirty}
      readOnly={readOnly}
      busy={busy}
      onSave={() => void save()}
      onDiscard={() => {
        setDraft(base);
        setErrors({});
      }}
      onClose={onClose}
      danger={
        <div className="ay-danger-zone">
          <b>{t('cliDangerTitle')}</b>
          <p>{t('cliDangerBody')}</p>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            {t('cliDelete', { name: tool.name })}
          </Button>
        </div>
      }
    >
      <div data-testid="connection-editor">
        <CliFields
          draft={draft}
          onChange={setDraft}
          errors={errors}
          nameTaken={nameTaken}
          status={
            <span className="ay-vrow">
              <BinaryStatus state={check} refHandle={ref?.handle} />
              {!readOnly && (
                <Button variant="ghost" size="sm" onClick={() => void verify()}>
                  {t('cliVerify')}
                </Button>
              )}
            </span>
          }
        />
      </div>
      {confirm && (
        <Dialog
          title={t('cliDeleteTitle', { name: tool.name })}
          message={t('cliDeleteBody')}
          confirmLabel={t('cliDeleteConfirm')}
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            try {
              await api.deleteCliTool(orgId, tool.id);
              refresh();
              toast.push({ tone: 'ok', text: t('cliDeleted') });
              setConfirm(false);
              onClose();
            } catch {
              setConfirm(false);
              toast.push({ tone: 'bad', text: t('cliSaveFailed') });
            }
          }}
        />
      )}
    </EditPanel>
  );
}

/** Configurações → CLIs: tabela com instalada/não instalado, "＋ Nova CLI" em modal e edição em painel. */
export function CliSection({
  api,
  orgId,
  isOwner = true,
}: {
  api: ChatApi;
  orgId: string;
  isOwner?: boolean;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const { agents, ref, settled } = useReferenceAgent(api, orgId);
  const tools = useQuery({
    queryKey: [...cliToolsKey(orgId), ref?.id ?? null],
    queryFn: () => api.cliTools(orgId, ref?.id),
    enabled: !!orgId && settled,
  });
  const current = tools.data?.find((c) => c.id === picked);
  const users = (id: string) =>
    (agents ?? []).filter((a) => a.cliToolIds.includes(id)).length;
  const showAction = isOwner && !tools.isError && !!tools.data?.length;
  return (
    <section aria-labelledby="set-clis">
      <SectionHeader
        id="set-clis"
        title={t('settingsClis')}
        description={t('cliIntro')}
        action={
          showAction && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              {`＋ ${t('cliNew')}`}
            </Button>
          )
        }
      />
      {!isOwner && <OwnerStrip text={t('cliOwnerOnly')} />}
      {tools.isError ? (
        <ErrorBar
          text={t('cliLoadFailed')}
          onRetry={() => void tools.refetch()}
        />
      ) : !tools.data ? (
        <ListSkeleton />
      ) : tools.data.length === 0 ? (
        <ConnectionsEmpty
          icon="›_"
          title={t('cliEmptyTitle')}
          body={t('cliEmptyBody')}
          isOwner={isOwner}
          askOwner={t('cliEmptyOwner')}
          ownerAction={
            <Button variant="primary" onClick={() => setCreating(true)}>
              {`＋ ${t('cliNew')}`}
            </Button>
          }
        />
      ) : (
        <>
          <SetTable
            label={t('settingsClis')}
            cols="minmax(0,2.2fr) minmax(0,1.3fr) minmax(0,1.2fr) 96px 14px"
            head={[
              t('cliColName'),
              t('mcpColState'),
              t('cliColVars'),
              t('connColAgents'),
            ]}
          >
            {tools.data.map((c) => (
              <ListRow
                key={c.id}
                testId="connection-row"
                picked={c.id === picked}
                onOpen={() => setPicked(c.id)}
              >
                <NameCell
                  icon="›_"
                  title={
                    <>
                      {c.name} <code>{c.command}</code>
                    </>
                  }
                  sub={c.description}
                />
                <div className="cc2">
                  {c.availability === 'installed' ? (
                    <Tag tone="ok">{t('cliInstalled')}</Tag>
                  ) : c.availability === 'missing' ? (
                    <Tag tone="danger">{t('cliMissing')}</Tag>
                  ) : (
                    <Tag tone="info">{t('cliUnknown')}</Tag>
                  )}
                  {c.trusted && <Tag tone="ok">{t('mcpTrustedYes')}</Tag>}
                </div>
                <div className="cc3">
                  {t('cliVars', { count: c.envNames.length })}
                </div>
                <AgentCount count={users(c.id)} />
              </ListRow>
            ))}
          </SetTable>
          <p className="ay-set-note">{t('cliSecretsNote')}</p>
        </>
      )}
      {creating && (
        <NewCliModal
          api={api}
          orgId={orgId}
          onClose={() => setCreating(false)}
        />
      )}
      {current && (
        <CliEditor
          key={current.id}
          api={api}
          orgId={orgId}
          tool={current}
          readOnly={!isOwner}
          onClose={() => setPicked(null)}
        />
      )}
    </section>
  );
}
