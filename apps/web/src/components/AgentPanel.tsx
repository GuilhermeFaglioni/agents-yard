import { AgentAvatar } from '@agents-yard/ui';
import { CircleCheck, Mail } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { avatarConfig } from '../chat/avatar';
import { liveStateOf } from '../chat/liveState';
import type { AgentDTO, TaskDTO } from '../chat/types';
import { isActive, STATUS_KEY } from '../tasks/model';
import { Button } from '../ui/Button';
import { Tag, type TagTone } from '../ui/Tag';
import { AgentLive } from './AgentCards';
import { LiveHelpButton } from './LivePresence';

const TONE: Record<TaskDTO['status'], TagTone> = {
  open: 'info',
  in_progress: 'info',
  in_review: 'warn',
  done: 'ok',
  blocked: 'danger',
  canceled: 'accent',
};

function TaskRows({
  tasks,
  onOpenTask,
}: {
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {tasks.map((task) => (
        <button
          type="button"
          key={task.id}
          className="ay-mbr"
          onClick={() => onOpenTask(task.id)}
        >
          <span className="st-t">
            <CircleCheck size={14} aria-hidden="true" /> {task.title}
          </span>
          <Tag tone={TONE[task.status]}>{t(STATUS_KEY[task.status])}</Tag>
        </button>
      ))}
    </>
  );
}

const titleOf = (tasks: TaskDTO[], agent: AgentDTO) =>
  agent.activity.taskId
    ? (tasks.find((x) => x.id === agent.activity.taskId)?.title ?? null)
    : null;

/** Aba "Perfil" do agente (wireframe 03). */
export function AgentProfile({
  agent,
  tasks,
  onOpenTask,
  onOpenChannel,
  onMessage,
}: {
  agent: AgentDTO;
  /** Tarefas atribuídas ao agente (qualquer estado). */
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
  /** GUI-24: pedido de ajuda que fica no canal da run (agente bloqueado sem tarefa). */
  onOpenChannel?: ((channelId: string) => void) | undefined;
  /** Mensagem: abre a DM com o agente. */
  onMessage?: ((agentId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const live = liveStateOf(agent.activity);
  const active = tasks.filter((x) => isActive(x.status));
  const connected = agent.machineId && agent.activity.state !== 'offline';
  return (
    <div>
      <div className="ay-idrow">
        <AgentAvatar
          config={avatarConfig(agent.avatar)}
          seed={agent.id}
          state={live.avatar}
          size={68}
          label={agent.name}
        />
        <div>
          <h3 className="ay-pname">{agent.name}</h3>
          <div className="ay-psub">
            @{agent.handle}
            {agent.role === 'workspace_bot' && ` · ${t('workspaceBot')}`}
          </div>
          {agent.yolo && (
            <div className="ay-yolo-warning" role="status">
              {t('yoloWarning')}
            </div>
          )}
          {onMessage && (
            <Button
              variant="primary"
              size="sm"
              className="ay-pmsg"
              onClick={() => onMessage(agent.id)}
            >
              <Mail size={14} aria-hidden="true" /> {t('dmMessage')}
            </Button>
          )}
        </div>
      </div>
      <AgentLive agent={agent} taskTitle={titleOf(tasks, agent)} />
      <LiveHelpButton
        live={live}
        className="ay-live-help"
        onOpen={(help) =>
          help.kind === 'task' ? onOpenTask(help.id) : onOpenChannel?.(help.id)
        }
      />
      {agent.description && <p className="ay-pdesc">{agent.description}</p>}
      <div className="ay-k">{t('agentBrainTitle')}</div>
      <div className="ay-field-row">
        <span>{t('agentModel')}</span>
        <span className="muted">{agent.model ?? t('modelDefault')}</span>
      </div>
      <div className="ay-field-row">
        <span>{t('agentComputer')}</span>
        <span className={connected ? 'ok' : 'bad'}>
          {connected ? t('agentComputerConnected') : t('agentComputerOff')}
        </span>
      </div>
      <div className="ay-k">{t('agentTeamsTitle')}</div>
      {agent.teams.length > 0 ? (
        <div className="ay-chips">
          {agent.teams.map((tm) => (
            <span className="chip" key={tm.id}>
              {tm.name}
            </span>
          ))}
        </div>
      ) : (
        <p className="ay-panel-hint">{t('agentNoTeams')}</p>
      )}
      <div className="ay-k">
        {t('agentTasksTitle', { count: active.length })}
      </div>
      {active.length > 0 ? (
        <TaskRows tasks={active} onOpenTask={onOpenTask} />
      ) : (
        <p className="ay-panel-hint">{t('agentNoTasks')}</p>
      )}
    </div>
  );
}

/** Aba "Tarefas" do painel do agente na DM: todas as tarefas atribuídas a ele; clicar abre a tarefa no painel. */
export function AgentTasksTab({
  tasks,
  onOpenTask,
}: {
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  return tasks.length > 0 ? (
    <TaskRows tasks={tasks} onOpenTask={onOpenTask} />
  ) : (
    <p className="ay-panel-hint">{t('agentNoTasks')}</p>
  );
}

/** Aba "Atividade": o estado ao vivo e as tarefas do agente (não há histórico detalhado no servidor ainda). */
export function AgentActivityTab({
  agent,
  tasks,
  onOpenTask,
}: {
  agent: AgentDTO;
  tasks: TaskDTO[];
  onOpenTask: (id: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div>
      <div className="ay-k">{t('agentActivityNow')}</div>
      <AgentLive agent={agent} taskTitle={titleOf(tasks, agent)} />
      <div className="ay-k">{t('agentActivityTasks')}</div>
      {tasks.length > 0 ? (
        <TaskRows tasks={tasks} onOpenTask={onOpenTask} />
      ) : (
        <p className="ay-panel-hint">{t('agentNoTasks')}</p>
      )}
      <p className="ay-panel-hint">{t('agentActivityNote')}</p>
    </div>
  );
}
