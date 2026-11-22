import { AgentAvatar } from '@agents-yard/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import { avatarConfig } from '../chat/avatar';
import type { AgentDTO, CliToolDTO, McpServerDTO } from '../chat/types';
import { agentsKey } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/Toast';
import { useRefresh } from './ConnectionsSettings';

/** Checkboxes de agentes (multi). Sem vínculo por padrão: ninguém ganha o conector sem escolher. */
export function AgentPicker({
  agents,
  value,
  onChange,
  legend,
}: {
  agents: AgentDTO[];
  value: string[];
  onChange: (ids: string[]) => void;
  legend: string;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="ay-chklist" data-testid="agent-picker">
      <legend>{legend}</legend>
      {agents.length === 0 && (
        <small className="ay-hint-inline">{t('connAgentsPickNone')}</small>
      )}
      {agents.map((a) => {
        const on = value.includes(a.id);
        return (
          <label className={`ay-chk${on ? ' on' : ''}`} key={a.id}>
            <input
              type="checkbox"
              checked={on}
              onChange={() =>
                onChange(
                  on ? value.filter((id) => id !== a.id) : [...value, a.id],
                )
              }
            />
            <AgentAvatar
              config={avatarConfig(a.avatar)}
              seed={a.id}
              state="idle"
              size={24}
              label={a.name}
            />
            {a.name}
          </label>
        );
      })}
    </fieldset>
  );
}

/** Vincula agentes a um conector já instalado (adiciona ao conjunto atual de cada agente). */
export function LinkAgentsModal({
  api,
  orgId,
  kind,
  rowId,
  name,
  agents,
  onClose,
}: {
  api: ChatApi;
  orgId: string;
  kind: 'mcp' | 'cli';
  rowId: string;
  name: string;
  agents: AgentDTO[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const refresh = useRefresh(orgId);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const candidates = agents.filter(
    (a) => !(kind === 'mcp' ? a.mcpServerIds : a.cliToolIds).includes(rowId),
  );
  const submit = async () => {
    setBusy(true);
    try {
      for (const a of candidates.filter((c) => ids.includes(c.id)))
        if (kind === 'mcp')
          await api.setAgentMcpServers(orgId, a.id, [...a.mcpServerIds, rowId]);
        else await api.setAgentCliTools(orgId, a.id, [...a.cliToolIds, rowId]);
      refresh();
      toast.push({ tone: 'ok', text: t('connLinked', { name }) });
      onClose();
    } catch {
      refresh();
      toast.push({ tone: 'bad', text: t('connLinkFailed') });
      setBusy(false);
    }
  };
  return (
    <Modal title={t('connLinkTitle', { name })} onClose={onClose}>
      <div className="ay-stack-form">
        <AgentPicker
          agents={candidates}
          value={ids}
          onChange={setIds}
          legend={t('connAgentsPickTitle')}
        />
      </div>
      <div className="ay-modal-actions">
        <Button variant="ghost" onClick={onClose}>
          {t('cancel')}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={ids.length === 0}
          onClick={() => void submit()}
        >
          {t('connLink')}
        </Button>
      </div>
    </Modal>
  );
}

/** Agentes vinculados ao conector: o DTO manda `linkedAgentIds`; sem ele, deduz dos vínculos dos agentes. */
export function linkedIdsOf(
  row: McpServerDTO | CliToolDTO,
  kind: 'mcp' | 'cli',
  agents: AgentDTO[] | undefined,
): string[] | undefined {
  if (row.linkedAgentIds) return row.linkedAgentIds;
  return agents
    ?.filter((a) =>
      (kind === 'mcp' ? a.mcpServerIds : a.cliToolIds).includes(row.id),
    )
    .map((a) => a.id);
}
export const trustedUnlinked = (
  row: McpServerDTO | CliToolDTO,
  kind: 'mcp' | 'cli',
  agents: AgentDTO[] | undefined,
) => row.trusted && linkedIdsOf(row, kind, agents)?.length === 0;

/** Faixa "confiável, mas nenhum agente usa" + ação de vincular; reutilizada nos painéis de preset, MCP e CLI. */
export function TrustedUnlinkedStrip({
  api,
  orgId,
  kind,
  row,
  readOnly,
  agents,
}: {
  api: ChatApi;
  orgId: string;
  kind: 'mcp' | 'cli';
  row: McpServerDTO | CliToolDTO;
  readOnly: boolean;
  /** Se omitido, busca (cache compartilhado) a lista de agentes. */
  agents?: AgentDTO[] | undefined;
}) {
  const { t } = useTranslation();
  const [linking, setLinking] = useState(false);
  const fetched = useQuery({
    queryKey: agentsKey(orgId),
    queryFn: () => api.agents(orgId),
    enabled: !!orgId && agents === undefined,
  });
  const list = agents ?? fetched.data;
  return (
    <>
      {trustedUnlinked(row, kind, list) && (
        <div
          className="ay-strip warn"
          role="note"
          data-testid="trusted-unlinked"
        >
          <span aria-hidden="true">⚠</span>{' '}
          <span>{t('connTrustedUnlinked')}</span>
          {!readOnly && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setLinking(true)}
            >
              {t('connLinkAgents')}
            </Button>
          )}
        </div>
      )}
      {linking && (
        <LinkAgentsModal
          api={api}
          orgId={orgId}
          kind={kind}
          rowId={row.id}
          name={row.name}
          agents={list ?? []}
          onClose={() => setLinking(false)}
        />
      )}
    </>
  );
}
