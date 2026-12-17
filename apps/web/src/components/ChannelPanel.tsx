import { AgentAvatar } from '@agents-yard/ui';
import { useQuery } from '@tanstack/react-query';
import { Check, Circle, Mail, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent, ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { TaskDTO } from '../chat/types';
import type { Presence } from '../shell/presence';
import { criterionView, STATUS_KEY } from '../tasks/model';
import { taskDetailKey } from '../tasks/taskCache';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { AssigneeAvatar } from './Assignee';
import { Markdown } from './Markdown';
import { PersonAvatar } from './PersonAvatar';

/**
 * Aba "Tarefa" (wireframe 01): a tarefa escolhida no cartão da conversa, com critérios e evidência
 * reais (carrega o detalhe `{task, events}`; o cartão do chat já dá o resumo enquanto isso).
 */
export function TaskTab({
  api,
  orgId,
  task,
  onOpenFull,
}: {
  api: ChatApi;
  orgId: string;
  task: TaskDTO | undefined;
  onOpenFull: (id: string) => void;
}) {
  const { t } = useTranslation();
  const detail = useQuery({
    queryKey: taskDetailKey(orgId, task?.id ?? ''),
    queryFn: () => api.task(orgId, task?.id as string),
    enabled: !!task,
  });
  if (!task) return <p className="ay-panel-hint">{t('taskPanelEmpty')}</p>;
  // o detalhe (com eventos) é mais novo que o resumo do chat
  const current = detail.data?.task ?? task;
  const views = criterionView(current, detail.data?.events ?? []);
  const passed = views.filter((v) => v.verdict === 'passed').length;
  return (
    <div className="ay-task-tab">
      <div className="ay-task-tab-head">
        <h3>{current.title}</h3>
        <Tag
          tone={
            current.status === 'done'
              ? 'ok'
              : current.status === 'blocked'
                ? 'danger'
                : current.status === 'in_review'
                  ? 'warn'
                  : 'info'
          }
        >
          {t(STATUS_KEY[current.status])}
        </Tag>
      </div>
      {current.description && <Markdown text={current.description} />}
      <div className="ay-k">{t('taskPanelPeople')}</div>
      <div className="ay-mem">
        <AssigneeAvatar assignee={current.assignee} size={26} />
        <span>
          {current.assignee.name}
          <small>{t('taskAssignee')}</small>
        </span>
      </div>
      <div className="ay-mem">
        <span className="ay-ver-dot" aria-hidden="true">
          <Check size={14} aria-hidden="true" />
        </span>
        <span>
          {current.verifier.name}
          <small>{t('taskVerifier')}</small>
        </span>
      </div>
      <div className="ay-k">
        {t('taskPanelCriteria', { count: `${passed}/${views.length}` })}
      </div>
      {views.map((c) => (
        <div className="ay-crit-row" key={c.id} data-verdict={c.verdict}>
          <div className={`ay-crit${c.verdict === 'passed' ? ' d' : ''}`}>
            <span aria-hidden="true">
              {c.verdict === 'passed' ? (
                <Check size={14} aria-hidden="true" />
              ) : c.verdict === 'failed' ? (
                <X size={14} aria-hidden="true" />
              ) : (
                <Circle size={14} aria-hidden="true" />
              )}
            </span>
            {c.text}
          </div>
          {c.evidence && (
            <div className="ay-evidence">
              <small>{t('taskEvidence')}</small>
              <Markdown text={c.evidence} />
            </div>
          )}
        </div>
      ))}
      <div className="ay-k">&nbsp;</div>
      <Button onClick={() => onOpenFull(current.id)}>
        {t('taskPanelOpenFull')}
      </Button>
    </div>
  );
}

/** Aba "Membros": pessoas e agentes do canal, com estado ao vivo e selo de chefe. */
export function MembersTab({
  people,
  agents,
  chiefId,
  selfId,
  presence,
  onMessage,
}: {
  people: { id: string; name: string }[];
  agents: ChannelAgent[];
  chiefId: string | null;
  selfId: string;
  presence: Record<string, Presence>;
  /** ✉ Mensagem: abre a DM com a pessoa ou o agente (não aparece para você mesmo). */
  onMessage?:
    | ((target: { kind: 'agent' | 'member'; id: string }) => void)
    | undefined;
}) {
  const { t } = useTranslation();
  const stateText = (id: string) => {
    const p = presence[id];
    return p?.dot === 'wait'
      ? t('presenceWaiting')
      : p?.dot === 'work'
        ? t('presenceWorking')
        : p?.dot === 'off'
          ? t('presenceOffline')
          : t('presenceIdle');
  };
  return (
    <div>
      <div className="ay-k">{`${t('channelPeople')} · ${people.length}`}</div>
      {people.map((p) => (
        <div className="ay-mem" key={p.id}>
          <PersonAvatar id={p.id} name={p.name} small />
          <span className="grow">
            {p.id === selfId ? `${p.name} (${t('you')})` : p.name}
          </span>
          {onMessage && p.id !== selfId && (
            <MessageButton
              name={p.name}
              onClick={() => onMessage({ kind: 'member', id: p.id })}
            />
          )}
        </div>
      ))}
      <div className="ay-k">{`${t('channelAgents')} · ${agents.length}`}</div>
      {agents.map((a) => (
        <div className="ay-mem" key={a.id}>
          <span className="ay-av-wrap">
            <AgentAvatar
              config={avatarConfig(a.avatar)}
              seed={a.id}
              state="idle"
              size={28}
              label={a.name}
            />
            <i
              className={`ay-st ${presence[a.id]?.dot ?? 'idle'}`}
              role="img"
              aria-label={stateText(a.id)}
            />
          </span>
          <span className="grow">
            {a.name}
            <small>
              {a.id === chiefId ? `${t('agentRoleChief')} · ` : ''}
              {stateText(a.id)}
            </small>
          </span>
          {onMessage && (
            <MessageButton
              name={a.name}
              onClick={() => onMessage({ kind: 'agent', id: a.id })}
            />
          )}
        </div>
      ))}
      <p className="ay-panel-hint">{t('membersAddHint')}</p>
    </div>
  );
}

/** Botão secundário "Mensagem" (ícone de envelope) das listas de membros (alvo ≥ 28px). */
function MessageButton({
  name,
  onClick,
}: {
  name: string;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Button size="sm" aria-label={t('dmMessageTo', { name })} onClick={onClick}>
      <Mail size={14} aria-hidden="true" /> {t('dmMessage')}
    </Button>
  );
}
