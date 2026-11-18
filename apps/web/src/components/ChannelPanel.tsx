import { AgentAvatar } from '@agents-yard/ui';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { TaskDTO } from '../chat/types';
import type { Presence } from '../shell/presence';
import { criteriaProgress, STATUS_KEY } from '../tasks/model';
import { Button } from '../ui/Button';
import { Tag } from '../ui/Tag';
import { Markdown } from './Markdown';
import { PersonAvatar } from './PersonAvatar';

/** Aba "Tarefa" (wireframe 01): resumo da tarefa escolhida no cartão da conversa. */
export function TaskTab({
  task,
  onOpenFull,
}: {
  task: TaskDTO | undefined;
  onOpenFull: (id: string) => void;
}) {
  const { t } = useTranslation();
  if (!task) return <p className="ay-panel-hint">{t('taskPanelEmpty')}</p>;
  const { done, total } = criteriaProgress(task);
  return (
    <div className="ay-task-tab">
      <div className="ay-task-tab-head">
        <h3>{task.title}</h3>
        <Tag
          tone={
            task.status === 'done'
              ? 'ok'
              : task.status === 'blocked'
                ? 'danger'
                : task.status === 'in_review'
                  ? 'warn'
                  : 'info'
          }
        >
          {t(STATUS_KEY[task.status])}
        </Tag>
      </div>
      {task.description && <Markdown text={task.description} />}
      <div className="ay-k">{t('taskPanelPeople')}</div>
      <div className="ay-mem">
        <span>
          {task.assignee.name}
          <small>{t('taskAssignee')}</small>
        </span>
      </div>
      <div className="ay-mem">
        <span>
          {task.verifier.name}
          <small>{t('taskVerifier')}</small>
        </span>
      </div>
      <div className="ay-k">
        {t('taskPanelCriteria', { count: `${done}/${total}` })}
      </div>
      {task.criteria.map((c) => (
        <div className="ay-crit" key={c.id}>
          <span aria-hidden="true">○</span> {c.text}
        </div>
      ))}
      <div className="ay-k">&nbsp;</div>
      <Button onClick={() => onOpenFull(task.id)}>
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
}: {
  people: { id: string; name: string }[];
  agents: ChannelAgent[];
  chiefId: string | null;
  selfId: string;
  presence: Record<string, Presence>;
}) {
  const { t } = useTranslation();
  const stateText = (id: string) => {
    const p = presence[id];
    return p?.dot === 'wait'
      ? t('presenceWaiting')
      : p?.dot === 'work'
        ? t('presenceWorking')
        : t('presenceIdle');
  };
  return (
    <div>
      <div className="ay-k">{`${t('channelPeople')} · ${people.length}`}</div>
      {people.map((p) => (
        <div className="ay-mem" key={p.id}>
          <PersonAvatar id={p.id} name={p.name} small />
          <span>{p.id === selfId ? `${p.name} (${t('you')})` : p.name}</span>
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
          <span>
            {a.name}
            <small>
              {a.id === chiefId ? `${t('agentRoleChief')} · ` : ''}
              {stateText(a.id)}
            </small>
          </span>
        </div>
      ))}
      <p className="ay-panel-hint">{t('membersAddHint')}</p>
    </div>
  );
}
