import { AgentAvatar } from '@agents-yard/ui';
import { useQuery } from '@tanstack/react-query';
import { Hourglass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChannelAgent, ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import { groupRuns, roleOfRun, taskRunsKey } from '../tasks/taskRuns';
import { StepsList } from './StepsList';

const ACTIVE = new Set(['queued', 'running']);
const hhmm = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

/**
 * "▸ Atividade · N execuções" do cartão da tarefa (e da aba Atividade do painel): execuções da árvore
 * agrupadas por subtarefa. Fechado por padrão; as consultas são revalidadas por `task.runs.updated`.
 */
export function TaskActivity({
  api,
  orgId,
  taskId,
  agents,
  titles = {},
  onOpenChannel,
  defaultOpen = false,
}: {
  api: ChatApi;
  orgId: string;
  taskId: string;
  agents: ChannelAgent[];
  /** Título por id de tarefa (cabeçalho do grupo). */
  titles?: Record<string, string>;
  onOpenChannel?: ((channelId: string) => void) | undefined;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: taskRunsKey(orgId, taskId),
    queryFn: () => {
      if (!api.taskRuns) throw new Error('taskRuns indisponível');
      return api.taskRuns(orgId, taskId);
    },
  });
  const data = q.data;
  if (!data || data.runs.length === 0) return null;
  const groups = groupRuns(data.rootTaskId, data.runs);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: o clique não deve selecionar o cartão
    // biome-ignore lint/a11y/useKeyWithClickEvents: o <summary> já é focável e aciona por teclado
    <details
      className="ay-activity-dd"
      open={defaultOpen}
      onClick={(e) => e.stopPropagation()}
    >
      <summary>{t('taskActivityCount', { count: data.runs.length })}</summary>
      {groups.map((g) => {
        const title =
          titles[g.taskId] ??
          g.runs.find((r) => r.task)?.task ??
          t('taskActivityUntitled');
        return (
          <section key={g.taskId} className="ay-activity-group">
            <h5>{g.taskId === data.rootTaskId ? title : `↳ ${title}`}</h5>
            {g.runs.map((r) => {
              const agent = agents.find((a) => a.id === r.agentId);
              const active = ACTIVE.has(r.status);
              return (
                <div key={r.id} className="ay-activity-run">
                  <div className="ay-activity-line">
                    <AgentAvatar
                      config={avatarConfig(agent?.avatar ?? null)}
                      seed={r.agentId}
                      state={active ? 'running' : 'idle'}
                      size={20}
                      label={agent?.name ?? '…'}
                    />
                    <b>{agent?.name ?? '…'}</b>
                    <span
                      className={`ay-activity-role ${r.status === 'failed' ? 'bad' : ''}`}
                      data-role={roleOfRun(r)}
                    >
                      {roleOfRun(r) === 'verifying' && (
                        <>
                          <Hourglass size={12} aria-hidden="true" />{' '}
                        </>
                      )}
                      {t(`taskRole_${roleOfRun(r)}`)}
                    </span>
                    <time dateTime={r.updatedAt}>{hhmm(r.updatedAt)}</time>
                  </div>
                  <StepsList
                    steps={r.steps}
                    active={false}
                    onOpenChannel={onOpenChannel}
                  />
                </div>
              );
            })}
          </section>
        );
      })}
    </details>
  );
}
