import { useQuery } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { TaskDTO } from '../chat/types';
import { TaskCard } from '../components/TaskCard';
import { TaskPanel } from '../components/TaskPanel';
import { COLUMNS, groupByColumn } from '../tasks/model';
import { tasksKey } from '../tasks/taskCache';

const route = getRouteApi('/app/tasks');

export function TaskBoard({
  tasks,
  onOpen,
}: {
  tasks: TaskDTO[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const grouped = groupByColumn(tasks);
  return (
    <div className="ay-board">
      {COLUMNS.map((c) => (
        <section key={c.id} className="ay-column" aria-label={t(c.labelKey)}>
          <h3>
            {t(c.labelKey)} <small>{grouped[c.id].length}</small>
          </h3>
          {grouped[c.id].map((task) => (
            <TaskCard key={task.id} task={task} onOpen={onOpen} />
          ))}
        </section>
      ))}
    </div>
  );
}

export function TasksPage() {
  const { api, me } = route.useRouteContext();
  const { task: openId } = route.useSearch();
  const navigate = useNavigate();
  const org = me.orgs[0];
  return (
    <TasksView
      api={api}
      orgId={org?.id ?? ''}
      memberId={org?.memberId}
      isOwner={org?.role === 'owner'}
      openId={openId}
      onOpen={(id) =>
        void navigate({ to: '/tasks', search: id ? { task: id } : {} })
      }
    />
  );
}

/** Página sem roteador (testável): abas, filtro por canal, quadro e painel. */
export function TasksView({
  api,
  orgId,
  memberId,
  isOwner,
  openId,
  onOpen: open,
}: {
  api: ChatApi;
  orgId: string;
  memberId?: string | undefined;
  isOwner?: boolean;
  openId?: string | undefined;
  onOpen: (id: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<'all' | 'mine'>('all');
  const [channelId, setChannelId] = useState('');
  const filter = {
    ...(channelId ? { channelId } : {}),
    ...(tab === 'mine' ? { mine: true } : {}),
  };
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
  });
  const tasks = useQuery({
    queryKey: tasksKey(orgId, filter),
    queryFn: () => api.tasks(orgId, filter),
    enabled: !!orgId,
  });
  return (
    <div className="ay-tasks">
      <header className="ay-chead">
        <h2>{t('tasksTitle')}</h2>
        <div role="tablist" className="ay-tabs">
          {(['all', 'mine'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={tab === k}
              className="ay-btn ghost sm"
              onClick={() => setTab(k)}
            >
              {t(k === 'all' ? 'tasksTabAll' : 'tasksTabMine')}
            </button>
          ))}
        </div>
        <select
          className="ay-field"
          aria-label={t('tasksFilterChannel')}
          value={channelId}
          onChange={(e) => setChannelId(e.target.value)}
        >
          <option value="">{t('tasksAllChannels')}</option>
          {channels.data?.map((c) => (
            <option key={c.id} value={c.id}>
              #{c.name}
            </option>
          ))}
        </select>
      </header>
      {tasks.isError && (
        <p className="ay-error" role="alert">
          {t('loadError')}
        </p>
      )}
      <div className="ay-tasks-body">
        <TaskBoard tasks={tasks.data ?? []} onOpen={open} />
        {openId && (
          <TaskPanel
            key={openId}
            api={api}
            orgId={orgId}
            taskId={openId}
            memberId={memberId}
            isOwner={isOwner ?? false}
            onClose={() => open(undefined)}
          />
        )}
      </div>
    </div>
  );
}
