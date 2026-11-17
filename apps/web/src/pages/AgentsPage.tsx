import { AgentAvatar } from '@agents-yard/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type AgentInput, ApiError } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO } from '../chat/types';
import { AgentForm, type AgentServerError } from '../components/AgentForm';
import { agentsKey, applyTeamEvent } from '../team/teamCache';

const route = getRouteApi('/app/agents');

/** Erros de escrita → chave tratada pelo formulário (409 em salvar = handle em uso, §6). */
export function saveErrorOf(e: unknown): AgentServerError {
  if (e instanceof ApiError && e.status === 409) return 'handle_taken';
  if (e instanceof ApiError && e.status === 403) return 'forbidden';
  return 'failed';
}
export function deleteErrorOf(e: unknown): AgentServerError {
  if (e instanceof ApiError && e.status === 409)
    return e.code === 'workspace_bot' ? 'workspace_bot' : 'agent_busy';
  if (e instanceof ApiError && e.status === 403) return 'forbidden';
  return 'failed';
}

export function AgentsPage() {
  const { t } = useTranslation();
  const { api, me } = route.useRouteContext();
  const orgId = me.orgs[0]?.id ?? '';
  const qc = useQueryClient();
  const agents = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
  });
  // `null` = painel fechado; `'new'` = criar
  const [editing, setEditing] = useState<AgentDTO | 'new' | null>(null);
  const [error, setError] = useState<AgentServerError | null>(null);

  const open = (v: AgentDTO | 'new' | null) => {
    setError(null);
    setEditing(v);
  };
  const save = async (input: AgentInput) => {
    setError(null);
    try {
      const saved =
        editing && editing !== 'new'
          ? await api.updateAgent(orgId, editing.id, input)
          : await api.createAgent(orgId, input);
      applyTeamEvent(qc, orgId, { type: 'agent.updated', agent: saved });
      setEditing(null);
    } catch (e) {
      setError(saveErrorOf(e));
    }
  };
  const remove = async () => {
    if (!editing || editing === 'new') return;
    setError(null);
    try {
      await api.deleteAgent(orgId, editing.id);
      applyTeamEvent(qc, orgId, { type: 'agent.deleted', agentId: editing.id });
      setEditing(null);
    } catch (e) {
      setError(deleteErrorOf(e));
    }
  };

  return (
    <div className="ay-page">
      <header className="ay-chead">
        <h2>{t('agentsTitle')}</h2>
        <button
          type="button"
          className="ay-btn primary sm"
          style={{ marginLeft: 'auto' }}
          onClick={() => open('new')}
        >
          {t('agentNew')}
        </button>
      </header>
      <div className="ay-page-body">
        {agents.isError && (
          <p className="ay-error" role="alert">
            {t('loadError')}
          </p>
        )}
        {agents.data?.length === 0 && (
          <p className="ay-empty">{t('noAgents')}</p>
        )}
        <ul className="ay-agent-list">
          {agents.data?.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                className="ay-agent-row"
                onClick={() => open(a)}
              >
                <AgentAvatar
                  config={avatarConfig(a.avatar)}
                  seed={a.id}
                  state="idle"
                  size={48}
                  label={a.name}
                />
                <span className="ay-agent-main">
                  <b>{a.name}</b> <small>@{a.handle}</small>
                  {a.role === 'workspace_bot' && (
                    <span className="ay-badge">{t('workspaceBot')}</span>
                  )}
                  <span className="ay-agent-desc">{a.description}</span>
                </span>
                <small className="ay-agent-model">
                  {a.model ?? t('modelDefault')}
                  {a.effort ? ` · ${a.effort}` : ''}
                </small>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {editing && (
        <AgentForm
          key={editing === 'new' ? 'new' : editing.id}
          agent={editing === 'new' ? undefined : editing}
          serverError={error}
          onSubmit={save}
          onDelete={editing === 'new' ? undefined : remove}
          onClose={() => open(null)}
        />
      )}
    </div>
  );
}
