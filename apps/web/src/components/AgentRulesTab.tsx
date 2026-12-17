import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { type AgentDTO, RULE_LIMIT, type RuleDTO } from '../chat/types';
import { agentRulesKey } from '../rules/cache';
import { ruleErrorKey } from '../rules/errors';
import { ruleProblem } from '../rules/text';
import { Button } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { RuleField } from './RuleField';

/** `código` entre crases vira <code>; o resto é texto puro (nada de HTML vindo da regra). */
function RuleText({ text }: { text: string }) {
  return (
    <p className="ay-rule-text">
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.length > 2 && part.startsWith('`') && part.endsWith('`') ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: pedaços estáticos de um texto
          <code key={i}>{part.slice(1, -1)}</code>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: pedaços estáticos de um texto
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </p>
  );
}

/**
 * Aba "Regras" do agente (passo 9, wireframe 10): qualquer membro lê e adiciona; só o dono ou o autor
 * edita/apaga. Contador x/50, texto até 500 caracteres. O servidor avisa cada mudança em `agent.rule.updated`.
 */
export function AgentRulesTab({
  api,
  orgId,
  agent,
  isOwner,
  memberId,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
  /** Meu id de membro: decide se sou autor da regra. */
  memberId?: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const key = agentRulesKey(orgId, agent.id);
  const rules = useQuery({
    queryKey: key,
    queryFn: () => api.agentRules(orgId, agent.id),
  });
  const members = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
  });
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<RuleDTO | null>(null);
  const [removing, setRemoving] = useState(false);

  if (rules.isError)
    return (
      <div>
        <p className="ay-error">{t('rulesLoadFailed')}</p>
        <Button variant="secondary" onClick={() => void rules.refetch()}>
          {t('retry')}
        </Button>
      </div>
    );
  if (!rules.data) return <Skeleton height={160} radius={10} />;
  const list = rules.data;
  const full = list.length >= RULE_LIMIT;
  const nameOf = (id: string | null) =>
    id === null
      ? t('ruleAuthorUnknown')
      : (members.data?.find((m) => m.id === id)?.name ?? '…');
  const canChange = (r: RuleDTO) =>
    isOwner || (!!memberId && r.authorMemberId === memberId);
  const fail = (e: unknown) => {
    toast.push({ tone: 'bad', text: t(ruleErrorKey(e)) });
    void qc.invalidateQueries({ queryKey: key });
  };
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  const add = async () => {
    if (ruleProblem(draft) || full) return;
    setAdding(true);
    try {
      await api.createRule(orgId, agent.id, draft.trim());
      setDraft('');
      toast.push({ tone: 'ok', text: t('ruleAdded') });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setAdding(false);
    }
  };
  const saveEdit = async () => {
    if (!editing || ruleProblem(editing.text)) return;
    setSaving(true);
    try {
      await api.updateRule(orgId, agent.id, editing.id, editing.text.trim());
      setEditing(null);
      toast.push({ tone: 'ok', text: t('ruleUpdated') });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (!deleting) return;
    setRemoving(true);
    try {
      await api.deleteRule(orgId, agent.id, deleting.id);
      toast.push({ tone: 'ok', text: t('ruleDeleted') });
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setRemoving(false);
      setDeleting(null);
    }
  };

  return (
    <div className="ay-rules">
      <div className="ay-rules-head">
        <b>{t('rulesTitle')}</b>
        <Tag tone={full ? 'warn' : 'accent'}>
          {t('rulesCount', { n: list.length, max: RULE_LIMIT })}
        </Tag>
      </div>
      <div
        className={`ay-meter${full ? ' full' : ''}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={RULE_LIMIT}
        aria-valuenow={list.length}
        aria-label={t('rulesTitle')}
      >
        <i
          style={{
            width: `${Math.min(100, (list.length / RULE_LIMIT) * 100)}%`,
          }}
        />
      </div>
      <p className="ay-panel-hint">{t('rulesHint')}</p>
      {full && (
        <div className="ay-strip warn" role="note">
          <TriangleAlert size={14} aria-hidden="true" /> {t('rulesFull')}
        </div>
      )}
      <form
        className="ay-rule-new"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <RuleField
          label={t('ruleNewLabel')}
          placeholder={t('ruleNewPlaceholder')}
          value={draft}
          onChange={setDraft}
          disabled={full}
        />
        <Button
          type="submit"
          variant="primary"
          loading={adding}
          disabled={full || ruleProblem(draft) !== null}
        >
          {t('ruleAdd')}
        </Button>
      </form>
      {list.length === 0 ? (
        <div className="ay-empty-sm">
          <h4>{t('rulesEmptyTitle')}</h4>
          <p className="ay-panel-hint">{t('rulesEmptyBody')}</p>
        </div>
      ) : (
        <ul className="ay-rule-list">
          {list.map((r) =>
            editing?.id === r.id ? (
              <li key={r.id} className="ay-rule editing">
                <RuleField
                  label={t('ruleEditLabel')}
                  value={editing.text}
                  onChange={(text) => setEditing({ id: r.id, text })}
                />
                <div className="ay-form-actions">
                  <Button
                    variant="primary"
                    loading={saving}
                    disabled={ruleProblem(editing.text) !== null}
                    onClick={() => void saveEdit()}
                  >
                    {t('ruleSave')}
                  </Button>
                  <Button variant="ghost" onClick={() => setEditing(null)}>
                    {t('cancel')}
                  </Button>
                </div>
              </li>
            ) : (
              <li key={r.id} className="ay-rule">
                <RuleText text={r.text} />
                <div className="ay-rule-meta-row">
                  <span className="ay-rule-who">
                    {nameOf(r.authorMemberId)}
                  </span>
                  <Tag tone="accent">{t(`ruleSource_${r.source}`)}</Tag>
                  <time dateTime={r.createdAt}>
                    {new Date(r.createdAt).toLocaleDateString(i18n.language)}
                  </time>
                  {canChange(r) && (
                    <span className="ay-rule-actions">
                      <Button
                        variant="ghost"
                        aria-label={t('ruleEditAria', { text: r.text })}
                        onClick={() => setEditing({ id: r.id, text: r.text })}
                      >
                        {t('ruleEdit')}
                      </Button>
                      <Button
                        variant="ghost"
                        aria-label={t('ruleDeleteAria', { text: r.text })}
                        onClick={() => setDeleting(r)}
                      >
                        {t('ruleDelete')}
                      </Button>
                    </span>
                  )}
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      {deleting && (
        <Dialog
          title={t('ruleDeleteTitle')}
          message={t('ruleDeleteBody')}
          confirmLabel={t('ruleDeleteConfirm')}
          danger
          loading={removing}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}
