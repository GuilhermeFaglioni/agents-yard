import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelPatch } from '../chat/api';
import type { ChannelDTO } from '../chat/types';
import { useChannel } from '../chat/useChannel';
import { ChannelSettings } from '../components/ChannelSettings';
import { Composer } from '../components/Composer';
import { MessageList } from '../components/MessageList';
import { TaskForm, type TaskFormInitial } from '../components/TaskForm';
import { applyTaskEvent } from '../tasks/taskCache';
import { agentsKey, applyTeamEvent, membersKey } from '../team/teamCache';

const route = getRouteApi('/app/channels/$channelId');

export function ChannelPage() {
  const { t, i18n } = useTranslation();
  const { channelId } = route.useParams();
  const { api, realtime } = route.useRouteContext();
  const { me, session } = route.useRouteContext();
  const org = me.orgs[0];
  const orgId = org?.id ?? '';
  const channels = useQuery({
    queryKey: ['channels', orgId],
    queryFn: () => api.channels(orgId),
  });
  const members = useQuery({
    queryKey: ['members', orgId, channelId],
    queryFn: () => api.members(orgId, channelId),
  });
  const orgPeople = useQuery({
    queryKey: ['orgMembers', orgId],
    queryFn: () => api.orgMembers(orgId),
    enabled: !!orgId,
  });
  const qc = useQueryClient();
  const allAgents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
  });
  const navigate = useNavigate();
  const [taskForm, setTaskForm] = useState<TaskFormInitial | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  const { state, send, retry, loadOlder, decideApproval, answerQuestion } =
    useChannel({
      api,
      realtime,
      orgId,
      channelId,
      author: { kind: 'member', id: session.user.id, name: session.user.name },
    });
  const summary = channels.data?.find((c) => c.id === channelId);
  const name = summary?.name ?? '';
  const channel: ChannelDTO = {
    id: channelId,
    name,
    topic: '',
    chiefAgentId: null,
    agentsAlwaysReply: false,
    createdAt: '',
    ...summary,
  };
  const guard = async (fn: () => Promise<unknown>) => {
    setSettingsError(false);
    try {
      await fn();
    } catch {
      setSettingsError(true);
    }
  };
  const patch = (p: ChannelPatch) =>
    guard(async () =>
      applyTeamEvent(qc, orgId, {
        type: 'channel.updated',
        channel: await api.updateChannel(orgId, channelId, p),
      }),
    );
  const refreshMembers = () =>
    qc.invalidateQueries({ queryKey: membersKey(orgId, channelId) });
  const addAgent = (id: string) =>
    guard(async () => {
      await api.addMember(orgId, channelId, { kind: 'agent', id });
      await refreshMembers();
    });
  const removeAgent = (id: string) =>
    guard(async () => {
      await api.removeMember(orgId, channelId, 'agent', id);
      await refreshMembers();
      // remover o chefe zera o chefe (§6)
      if (channel.chiefAgentId === id)
        applyTeamEvent(qc, orgId, {
          type: 'channel.updated',
          channel: { ...channel, chiefAgentId: null },
        });
    });
  const addPerson = (id: string) =>
    guard(async () => {
      await api.addMember(orgId, channelId, { kind: 'member', id });
      await refreshMembers();
    });
  const removePerson = (id: string) =>
    guard(async () => {
      await api.removeMember(orgId, channelId, 'member', id);
      await refreshMembers();
    });
  const agents = members.data?.agents ?? [];
  const lang = i18n.language === 'en-US' ? 'en-US' : 'pt-BR';

  return (
    <>
      <header className="ay-chead">
        <h2>
          <span aria-hidden="true">#</span> {name}
        </h2>
        {channel.topic && (
          <span className="meta ay-topic">{channel.topic}</span>
        )}
        {members.data && (
          <span className="meta">
            {t('members', {
              members: members.data.members.length,
              agents: agents.length,
            })}
          </span>
        )}
        <button
          type="button"
          className="ay-btn ghost sm"
          style={{ marginLeft: 'auto' }}
          onClick={() => setTaskForm({})}
        >
          {t('taskNew')}
        </button>
        <button
          type="button"
          className="ay-btn ghost sm"
          aria-expanded={settingsOpen}
          onClick={() => setSettingsOpen(!settingsOpen)}
        >
          {t('channelSettings')}
        </button>
      </header>
      {settingsOpen && (
        <>
          <ChannelSettings
            key={channelId}
            channel={channel}
            people={members.data?.members ?? []}
            orgPeople={orgPeople.data ?? []}
            memberAgents={(allAgents.data ?? []).filter((a) =>
              agents.some((m) => m.id === a.id),
            )}
            allAgents={allAgents.data ?? []}
            onPatch={patch}
            onAddAgent={addAgent}
            onRemoveAgent={removeAgent}
            onAddPerson={addPerson}
            onRemovePerson={removePerson}
            onClose={() => setSettingsOpen(false)}
          />
          {settingsError && (
            <p className="ay-error ay-panel-error" role="alert">
              {t('errGeneric')}
            </p>
          )}
        </>
      )}
      <MessageList
        key={`messages-${channelId}`}
        state={state}
        agents={allAgents.data ?? agents}
        lang={lang}
        onRetry={retry}
        onNearTop={loadOlder}
        onDecide={decideApproval}
        onAnswer={answerQuestion}
        onOpenTask={(id) =>
          void navigate({ to: '/tasks', search: { task: id } })
        }
        onMakeTask={(m) =>
          setTaskForm({
            title: m.body.split('\n')[0]?.slice(0, 200) ?? '',
            description: m.body,
            sourceMessageId: m.id,
          })
        }
      />
      {taskForm && (
        <TaskForm
          key={taskForm.sourceMessageId ?? 'new'}
          channelId={channelId}
          agents={agents}
          initial={taskForm}
          onClose={() => setTaskForm(null)}
          onSubmit={async (input) =>
            applyTaskEvent(
              qc,
              orgId,
              {
                type: 'task.updated',
                task: await api.createTask(orgId, input),
              },
              session.user.id,
            )
          }
        />
      )}
      <Composer
        key={`composer-${channelId}`}
        channelId={channelId}
        agents={agents}
        onSend={send}
      />
    </>
  );
}
