/**
 * Configurações → Servidor MCP (GUI-46, spec mcp/02). Cada membro cria e revoga os próprios tokens; o token
 * aparece uma vez, com o comando pronto do Claude Code.
 */
import { Check, Copy, KeyRound } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ErrorBar,
  GroupTitle,
  SectionHeader,
  SettingsGroup,
  SettingsRow,
} from '../components/settings/parts';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { fetchMcpTokensApi, type McpToken, type McpTokensApi } from './api';

/** "Disparar workflows" entra quando o motor de workflows (GUI-49) estiver na base. */
const OFFERED_SCOPES = ['read', 'tasks:create', 'approvals:decide'] as const;
type OfferedScope = (typeof OFFERED_SCOPES)[number];
const DEFAULT_SCOPES: OfferedScope[] = ['read', 'tasks:create'];

/** i18next usa ":" como separador de namespace, então a chave troca ":" por "_". */
const scopeKey = (scope: string) => `mcpScope_${scope.replace(':', '_')}`;

export const mcpEndpoint = () => `${window.location.origin}/mcp`;
export const claudeCommand = (token: string) =>
  `claude mcp add --transport http agents-yard ${mcpEndpoint()} --header "Authorization: Bearer ${token}"`;

function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => {},
        );
      }}
    >
      {copied ? (
        <Check size={14} aria-hidden="true" />
      ) : (
        <Copy size={14} aria-hidden="true" />
      )}{' '}
      {t(copied ? 'mcpCopied' : 'mcpCopy')}
    </Button>
  );
}

export function McpTokensSection({
  orgId,
  api = fetchMcpTokensApi,
}: {
  orgId: string;
  api?: McpTokensApi;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nameId = useId();
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<OfferedScope[]>(DEFAULT_SCOPES);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setTokens(await api.list(orgId));
    } catch {
      setLoadError(true);
    }
  }, [api, orgId]);
  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (scope: OfferedScope) =>
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((item) => item !== scope)
        : OFFERED_SCOPES.filter(
            (item) => item === scope || current.includes(item),
          ),
    );

  const create = async () => {
    if (!name.trim()) return;
    setCreating(true);
    try {
      const result = await api.create(orgId, {
        name: name.trim(),
        scopes: OFFERED_SCOPES.filter((scope) => scopes.includes(scope)),
      });
      setCreated(result.token);
      setTokens((current) => [result.accessToken, ...(current ?? [])]);
      setName('');
      setScopes(DEFAULT_SCOPES);
    } catch {
      toast.push({ tone: 'bad', text: t('mcpCreateError') });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (token: McpToken) => {
    try {
      await api.revoke(orgId, token.id);
      setTokens((current) =>
        (current ?? []).filter((item) => item.id !== token.id),
      );
      toast.push({ tone: 'ok', text: t('mcpRevoked') });
    } catch {
      toast.push({ tone: 'bad', text: t('mcpRevokeError') });
    }
  };

  const when = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(iso));

  return (
    <>
      <SectionHeader title={t('mcpTab')} description={t('mcpIntro')} />
      <SettingsGroup>
        <SettingsRow label={t('mcpAddress')} hint={t('mcpAddressHint')}>
          <code className="ay-set-mcpurl">{mcpEndpoint()}</code>
          <CopyButton text={mcpEndpoint()} />
        </SettingsRow>
      </SettingsGroup>

      {created && (
        <div className="ay-set-mcpnew" role="status">
          <p className="ay-set-mcpnew-title">
            <KeyRound size={16} aria-hidden="true" /> {t('mcpTokenOnce')}
          </p>
          <span className="ay-set-mcpnew-label">{t('mcpTokenLabel')}</span>
          <div className="ay-set-mcpcode">
            <code>{created}</code>
            <CopyButton text={created} />
          </div>
          <span className="ay-set-mcpnew-label">{t('mcpCommandLabel')}</span>
          <div className="ay-set-mcpcode">
            <code>{claudeCommand(created)}</code>
            <CopyButton text={claudeCommand(created)} />
          </div>
          <Button size="sm" onClick={() => setCreated(null)}>
            {t('mcpDismiss')}
          </Button>
        </div>
      )}

      <GroupTitle count={tokens?.length}>{t('mcpTokens')}</GroupTitle>
      {loadError ? (
        <ErrorBar text={t('mcpLoadError')} onRetry={() => void load()} />
      ) : tokens === null ? (
        <SettingsGroup>
          <div className="ay-set-mcpload">
            <Skeleton height={44} />
          </div>
        </SettingsGroup>
      ) : tokens.length === 0 ? (
        <p className="ay-set-mcpempty">{t('mcpNoTokens')}</p>
      ) : (
        <SettingsGroup>
          {tokens.map((token) => (
            <div key={token.id} className="ay-set-srow ay-set-mcptoken">
              <div className="l">
                <b>{token.name}</b>
                <small>
                  <code>{token.prefix}…</code> ·{' '}
                  {token.lastUsedAt
                    ? t('mcpLastUsed', { when: when(token.lastUsedAt) })
                    : t('mcpNeverUsed')}
                </small>
                <span className="ay-set-mcpscopes">
                  {token.scopes.map((scope) => (
                    <Tag
                      key={scope}
                      tone={scope === 'approvals:decide' ? 'warn' : 'info'}
                    >
                      {t(scopeKey(scope))}
                    </Tag>
                  ))}
                </span>
              </div>
              <div className="ctl">
                <Button
                  size="sm"
                  variant="danger"
                  aria-label={`${t('mcpRevoke')} ${token.name}`}
                  onClick={() => void revoke(token)}
                >
                  {t('mcpRevoke')}
                </Button>
              </div>
            </div>
          ))}
        </SettingsGroup>
      )}

      <GroupTitle>{t('mcpNewToken')}</GroupTitle>
      <SettingsGroup>
        <SettingsRow label={t('mcpTokenName')} htmlFor={nameId}>
          <input
            id={nameId}
            className="ay-field"
            value={name}
            maxLength={80}
            placeholder={t('mcpTokenNamePlaceholder')}
            onChange={(event) => setName(event.target.value)}
          />
        </SettingsRow>
        <fieldset className="ay-set-mcpfield">
          <legend>{t('mcpScopes')}</legend>
          {OFFERED_SCOPES.map((scope) => {
            const hint =
              scope === 'read'
                ? t('mcp_read_hint')
                : scope === 'approvals:decide'
                  ? t('mcpApprovalsHint')
                  : null;
            const inputId = `${nameId}-${scope}`;
            return (
              <div key={scope} className="ay-set-mcpscope">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={scopes.includes(scope)}
                  disabled={scope === 'read'}
                  aria-describedby={hint ? `${inputId}-hint` : undefined}
                  onChange={() => toggle(scope)}
                />
                <span>
                  <label htmlFor={inputId}>{t(scopeKey(scope))}</label>
                  {hint && <small id={`${inputId}-hint`}>{hint}</small>}
                </span>
              </div>
            );
          })}
        </fieldset>
        <div className="ay-set-mcpactions">
          <Button
            variant="primary"
            disabled={!name.trim()}
            loading={creating}
            onClick={() => void create()}
          >
            {t(creating ? 'mcpCreating' : 'mcpCreate')}
          </Button>
        </div>
      </SettingsGroup>
    </>
  );
}
