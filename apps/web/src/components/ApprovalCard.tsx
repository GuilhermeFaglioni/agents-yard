import { RiskSignal } from '@agents-yard/ui';
import {
  ChevronDown,
  ChevronUp,
  OctagonAlert,
  Pin,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApprovalDTO } from '../chat/types';
import { parseMcpApproval, plainConnectorText } from '../connections/model';
import { parseAddRule } from '../rules/addRule';
import { oneLine, ruleProblem } from '../rules/text';
import { Button } from '../ui/Button';
import { Switch } from '../ui/Switch';
import { Tag } from '../ui/Tag';
import { RuleField } from './RuleField';
import {
  DesktopApprovalDialog,
  isBrowserApproval,
  isDesktopApproval,
} from './ScreenApproval';

const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

export function ApprovalCard({
  approval,
  error,
  onDecide,
  onOpenMcpSettings,
  onOpenRules,
  isOwner = false,
  agentName = '',
}: {
  approval: ApprovalDTO;
  error?: 'forbidden' | 'failed' | 'ruleLimit' | undefined;
  onDecide: (
    id: string,
    decision: 'approve' | 'deny',
    opts?: { rememberRule: string } | { validity: '15m' | '1h' | 'run' },
  ) => unknown;
  /** Passo 10: só o dono decide o desktop; os demais veem o diálogo desabilitado. */
  isOwner?: boolean;
  agentName?: string;
  /** Aprovação de MCP: link "Configurações → MCPs" nos detalhes. */
  onOpenMcpSettings?: (() => void) | undefined;
  /** "Ver regras" depois de negar com "Lembrar como regra": abre a aba Regras do agente. */
  onOpenRules?: ((agentId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [denying, setDenying] = useState(false);
  const [remember, setRemember] = useState(false);
  const [rule, setRule] = useState('');
  // intenção de lembrar: o cartão só afirma "regra salva" quando a negação chega como `denied`
  const [wantedRule, setWantedRule] = useState(false);
  const pending = approval.status === 'pending';
  const addRule = parseAddRule(approval);
  const mcp = parseMcpApproval(approval);
  const mcpElicitation = mcp?.elicitation === true;
  const mcpElicitationReasons: Record<string, string> = {
    yard_mcp_elicitation_url_unsupported: t('approvalMcpUrlUnsupported'),
    yard_mcp_elicitation_schema_unsupported: t('approvalMcpSchemaUnsupported'),
    yard_mcp_elicitation_message_invalid: t('approvalMcpMessageInvalid'),
    yard_mcp_elicitation_not_received: t('approvalMcpNotReceived'),
    yard_mcp_elicitation_duplicate: t('approvalMcpDuplicate'),
    yard_mcp_elicitation_limit: t('approvalMcpLimit'),
  };
  const [dialog, setDialog] = useState(false);
  const desktop = isDesktopApproval(approval);
  const browserTool = isBrowserApproval(approval);
  const decide = (d: 'approve' | 'deny', opts?: { rememberRule: string }) => {
    setBusy(true);
    // Volta a habilitar quando a ação termina (inclusive se o reload após 409 falhar).
    const call = opts
      ? onDecide(approval.id, d, opts)
      : onDecide(approval.id, d);
    void Promise.resolve(call).finally(() => setBusy(false));
  };
  const startDeny = () => {
    // pedido add_rule: negar é só não salvar; não há o que "lembrar"
    // pedido add_rule e ferramentas de navegador: negar é direto (não há regra a lembrar)
    if (addRule || browserTool || mcpElicitation) return decide('deny');
    setRule(
      t('ruleDenyPrefill', {
        what: oneLine(approval.detail || approval.title, 400),
      }),
    );
    setDenying(true);
  };
  const confirmDeny = () => {
    const text = rule.trim();
    setWantedRule(remember);
    decide('deny', remember ? { rememberRule: text } : undefined);
  };
  const who = approval.decidedBy?.name;
  const mcpReason = mcpElicitation
    ? mcpElicitationReasons[approval.reason ?? '']
    : undefined;
  // Cancelado antes de a pessoa poder responder: não é prazo vencido.
  const canceledBySystem =
    mcpReason !== undefined &&
    approval.reason !== 'yard_mcp_elicitation_not_received';
  return (
    <section
      className={`ay-card ay-appr ${approval.status}`}
      aria-labelledby={`appr-${approval.id}`}
    >
      {pending && <Tag tone="warn">{t('approvalHeading')}</Tag>}
      {addRule && <Tag tone="accent">{t('addRuleBadge')}</Tag>}
      {desktop && <Tag tone="warn">{t('approvalDesktopBadge')}</Tag>}
      {browserTool && <Tag tone="accent">{t('approvalBrowserBadge')}</Tag>}
      {mcp && (
        <Tag tone="accent">{t('approvalMcpBadge', { server: mcp.server })}</Tag>
      )}
      <h4 id={`appr-${approval.id}`}>
        <ShieldAlert size={16} aria-hidden="true" /> {approval.title}
      </h4>
      {addRule ? (
        <>
          <blockquote
            className="ay-card-detail add-rule"
            data-testid="add-rule-text"
          >
            {addRule.text}
          </blockquote>
          {pending && <p className="ay-card-more">{t('addRuleNote')}</p>}
        </>
      ) : desktop ? (
        <p className="ay-card-detail untrusted">
          <small>{t('scrReasonUntrusted')} </small>
          {approval.detail}
        </p>
      ) : mcp ? (
        <>
          {mcpElicitation ? (
            <>
              <p className="ay-card-detail mcp">
                <small>{t('approvalMcpMessageByConnector')}</small>
                <br />
                <span>{plainConnectorText(approval.detail)}</span>
              </p>
              <dl className="ay-card-context mcp-elicitation-context">
                <dt>{t('approvalMcpConnector')}</dt>
                <dd>{mcp.server}</dd>
                {mcp.tool && (
                  <>
                    <dt>{t('approvalMcpTool')}</dt>
                    <dd>
                      <code>{mcp.tool}</code>
                    </dd>
                  </>
                )}
                {approval.mcpElicitation?.field && (
                  <>
                    {!approval.mcpElicitation.field.value && (
                      <>
                        <dt>{t('approvalMcpField')}</dt>
                        <dd>{approval.mcpElicitation.field.name}</dd>
                      </>
                    )}
                    {approval.mcpElicitation.field.title && (
                      <>
                        <dt>
                          {t(
                            approval.mcpElicitation.field.value
                              ? 'approvalMcpQuestion'
                              : 'approvalMcpFieldTitle',
                          )}
                        </dt>
                        <dd>{approval.mcpElicitation.field.title}</dd>
                      </>
                    )}
                    {approval.mcpElicitation.field.description && (
                      <>
                        <dt>{t('approvalMcpFieldDescription')}</dt>
                        <dd>{approval.mcpElicitation.field.description}</dd>
                      </>
                    )}
                    <dt>{t('approvalMcpValueSent')}</dt>
                    <dd>
                      {t(
                        approval.mcpElicitation.field.value
                          ? 'approvalMcpAllowOnce'
                          : 'approvalMcpBooleanYes',
                      )}
                    </dd>
                  </>
                )}
              </dl>
            </>
          ) : (
            <p className="ay-card-detail mcp">
              <code>{`${mcp.server} › ${mcp.tool}`}</code>
            </p>
          )}
        </>
      ) : (
        <pre className="ay-card-detail">{approval.detail}</pre>
      )}
      {(approval.directory || approval.reason || approval.risk) && (
        <dl className="ay-card-context">
          {approval.directory && (
            <>
              <dt>{t('approvalDirectory')}</dt>
              <dd>
                <code>{approval.directory}</code>
              </dd>
            </>
          )}
          {approval.reason && (
            <>
              <dt>{t('approvalReason')}</dt>
              <dd>{mcpReason ?? approval.reason}</dd>
            </>
          )}
          {approval.risk && (
            <>
              <dt>{t('approvalRisk')}</dt>
              <dd>
                <RiskSignal
                  risk={approval.risk}
                  label={t(`approvalRisk${capitalize(approval.risk)}`)}
                  icon={
                    approval.risk === 'low' ? (
                      <ShieldCheck size={14} aria-hidden="true" />
                    ) : approval.risk === 'medium' ? (
                      <TriangleAlert size={14} aria-hidden="true" />
                    ) : (
                      <OctagonAlert size={14} aria-hidden="true" />
                    )
                  }
                />
              </dd>
            </>
          )}
        </dl>
      )}
      {pending && error && (
        <div className="ay-msg-status failed" role="alert">
          {error === 'forbidden'
            ? t('approvalForbidden')
            : error === 'ruleLimit'
              ? t('ruleLimitReached')
              : t('actionFailed')}
        </div>
      )}
      {pending && desktop ? (
        <>
          <div className="ay-card-actions">
            <Button
              variant="primary"
              onClick={(e) => {
                e.currentTarget.focus();
                setDialog(true);
              }}
            >
              {t('desktopApprovalReview')}
            </Button>
          </div>
          {dialog && (
            <DesktopApprovalDialog
              approval={approval}
              agentName={agentName}
              isOwner={isOwner}
              onDecide={onDecide}
              onClose={() => setDialog(false)}
            />
          )}
        </>
      ) : pending && denying ? (
        <div className="ay-deny-form">
          <div className="ay-swrow">
            <div>
              <span id={`rem-${approval.id}`}>{t('rememberRuleLabel')}</span>
              <small>{t('rememberRuleHint')}</small>
            </div>
            <Switch
              labelledBy={`rem-${approval.id}`}
              checked={remember}
              onChange={setRemember}
              autoFocus
            />
          </div>
          {remember && (
            <RuleField
              label={t('ruleDenyFieldLabel')}
              value={rule}
              onChange={setRule}
              autoFocus
            />
          )}
          <div className="ay-card-actions">
            <Button
              variant="danger"
              disabled={
                (busy && !error) || (remember && ruleProblem(rule) !== null)
              }
              onClick={confirmDeny}
            >
              {t('denyConfirm')}
            </Button>
            <Button
              variant="ghost"
              disabled={busy && !error}
              onClick={() => setDenying(false)}
            >
              {t('ruleDenyCancel')}
            </Button>
          </div>
        </div>
      ) : pending ? (
        <>
          <div className="ay-card-actions">
            <Button
              variant="primary"
              disabled={busy && !error}
              onClick={() => decide('approve')}
            >
              {t('approve')}
            </Button>
            <Button
              variant="secondary"
              disabled={busy && !error}
              onClick={startDeny}
            >
              {t('deny')}
            </Button>
            <Button
              variant="ghost"
              aria-expanded={more}
              onClick={() => setMore(!more)}
            >
              {t(more ? 'approvalLess' : 'approvalMore')}{' '}
              {more ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
            </Button>
          </div>
          {more && mcp && (
            <p className="ay-card-more">
              {mcpElicitation ? (
                t('approvalMcpElicitationDetails')
              ) : (
                <>
                  <span>{t('approvalMcpDetails', { server: mcp.server })}</span>{' '}
                  <button
                    type="button"
                    className="ay-lnk"
                    onClick={() => onOpenMcpSettings?.()}
                  >
                    {t('approvalMcpSettingsLink')}
                  </button>
                </>
              )}
            </p>
          )}
          {more && (
            <p className="ay-card-more">
              {new Date(approval.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
              {' · '}
              {t('approvalExpires', {
                when: new Date(approval.expiresAt).toLocaleString([], {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }),
              })}
            </p>
          )}
        </>
      ) : (
        <p className="ay-card-result">
          {approval.status === 'expired'
            ? t(canceledBySystem ? 'approvalMcpCanceled' : 'approvalExpired')
            : approval.status === 'approved'
              ? t('approvalApproved')
              : t('approvalDenied')}
          {who && ` · ${t('byPerson', { name: who })}`}
          {approval.status === 'approved' &&
            approval.validity &&
            ` · ${t(`validity_${approval.validity}`)}`}
        </p>
      )}
      {approval.status === 'denied' && wantedRule && (
        <p className="ay-card-result">
          <Pin size={14} aria-hidden="true" /> {t('ruleRemembered')}{' '}
          {onOpenRules && (
            <button
              type="button"
              className="ay-lnk"
              onClick={() => onOpenRules(approval.agentId)}
            >
              {t('ruleSeeRules')}
            </button>
          )}
        </p>
      )}
    </section>
  );
}
