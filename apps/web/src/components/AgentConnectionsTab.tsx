import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug, SquareTerminal, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { AgentDTO, CliToolDTO, McpServerDTO } from '../chat/types';
import { cliToolsKey, mcpServersKey } from '../connections/cache';
import { cliUsable, mcpUsable } from '../connections/model';
import { agentsKey, applyTeamEvent } from '../team/teamCache';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { useToast } from '../ui/Toast';

type ManageTab = 'mcps' | 'clis';

/** Linha com chave: bloqueada (aria-disabled) quando não dá para ligar, com a ação orientada abaixo. */
function ConnRow({
  icon,
  name,
  on,
  locked,
  busy,
  sub,
  tags,
  onToggle,
}: {
  icon: React.ReactNode;
  name: string;
  on: boolean;
  locked: boolean;
  busy: boolean;
  sub: React.ReactNode;
  tags: React.ReactNode;
  onToggle: () => void;
}) {
  return (
    <div className="ay-trow">
      <span className="ay-ico" aria-hidden="true">
        {icon}
      </span>
      <div className="ay-trow-main">
        <b>{name}</b>
        <small>{sub}</small>
        <div className="ay-tags">{tags}</div>
      </div>
      <button
        type="button"
        role="switch"
        className="ay-switch"
        aria-label={name}
        aria-checked={on}
        aria-disabled={locked || busy || undefined}
        aria-busy={busy || undefined}
        onClick={() => {
          if (!locked && !busy) onToggle();
        }}
      />
    </div>
  );
}

/**
 * Aba "Conexões" do agente (wireframe 07): MCPs e CLIs da organização, cada um com chave. Só o dono liga;
 * cada troca salva na hora. MCP OAuth fora de "conectado" e CLI ausente ficam desativados com ação orientada.
 */
export function AgentConnectionsTab({
  api,
  orgId,
  agent,
  isOwner,
  onManage,
  onOpenTools,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
  /** Leva a Configurações → MCPs/CLIs (cadastro, reconexão). */
  onManage?: ((tab: ManageTab) => void) | undefined;
  /** Leva à aba Ferramentas do mesmo agente (ligar o Bash). */
  onOpenTools?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const mcps = useQuery({
    queryKey: mcpServersKey(orgId),
    queryFn: () => api.mcpServers(orgId),
  });
  const clis = useQuery({
    queryKey: [...cliToolsKey(orgId), agent.id],
    queryFn: () => api.cliTools(orgId, agent.id),
  });
  if (mcps.isError || clis.isError)
    return <p className="ay-error">{t('connLoadFailed')}</p>;
  if (!mcps.data || !clis.data) return <Skeleton height={140} radius={10} />;

  const linkedMcp = new Set(agent.mcpServerIds);
  const linkedCli = new Set(agent.cliToolIds);
  /** Mescla sobre o agente mais recente do cache, não sobre a prop (pode ter ficado velha durante o request). */
  const putAgent = (next: Partial<AgentDTO>) => {
    const latest =
      qc
        .getQueryData<AgentDTO[]>(agentsKey(orgId))
        ?.find((a) => a.id === agent.id) ?? agent;
    applyTeamEvent(qc, orgId, {
      type: 'agent.updated',
      agent: { ...latest, ...next },
    });
  };
  const save = async (run: () => Promise<unknown>, next: Partial<AgentDTO>) => {
    if (saving) return;
    setSaving(true);
    try {
      await run();
      putAgent(next);
      toast.push({ tone: 'ok', text: t('connSaved') });
    } catch {
      toast.push({ tone: 'bad', text: t('connSaveFailed') });
    } finally {
      setSaving(false);
    }
  };
  const toggleMcp = (m: McpServerDTO) => {
    const set = new Set(linkedMcp);
    if (!set.delete(m.id)) set.add(m.id);
    const ids = mcps.data.filter((x) => set.has(x.id)).map((x) => x.id);
    void save(() => api.setAgentMcpServers(orgId, agent.id, ids), {
      mcpServerIds: ids,
    });
  };
  const toggleCli = (c: CliToolDTO) => {
    const set = new Set(linkedCli);
    if (!set.delete(c.id)) set.add(c.id);
    const ids = clis.data.filter((x) => set.has(x.id)).map((x) => x.id);
    void save(() => api.setAgentCliTools(orgId, agent.id, ids), {
      cliToolIds: ids,
    });
  };
  const cliOn = clis.data.filter((c) => linkedCli.has(c.id));
  const bashOff = cliOn.length > 0 && !agent.tools.includes('Bash');

  if (mcps.data.length === 0 && clis.data.length === 0)
    return (
      <div className="ay-skills-empty" data-testid="connections-empty">
        <div className="ay-skills-empty-ill" aria-hidden="true">
          <Plug size={30} aria-hidden="true" />
        </div>
        <h4>{t('connEmptyTitle')}</h4>
        <p>{t('connEmptyBody')}</p>
        {isOwner ? (
          <button
            type="button"
            className="ay-btn primary"
            onClick={() => onManage?.('mcps')}
          >
            {t('connManage')}
          </button>
        ) : (
          <p className="ay-panel-hint">{t('connOwnerEmpty')}</p>
        )}
      </div>
    );

  return (
    <div>
      <div className="ay-skbar">
        <p className="ay-panel-hint">{t('connIntro', { name: agent.name })}</p>
        <button
          type="button"
          className="ay-lnk"
          onClick={() => onManage?.('mcps')}
        >
          {t(isOwner ? 'connManage' : 'connViewAll')}
        </button>
      </div>
      {!isOwner && (
        <div className="ay-strip warn" role="note">
          {t('ownerOnlyStrip')}
        </div>
      )}
      {bashOff && (
        <div className="ay-strip warn" role="note">
          <TriangleAlert size={14} aria-hidden="true" />{' '}
          <span>{t('connBashOff')}</span>{' '}
          <button
            type="button"
            className="ay-lnk"
            onClick={() => onOpenTools?.()}
          >
            {t('connBashOffLink')}
          </button>
        </div>
      )}
      <div className="ay-k">
        {t('connMcpCount', {
          n: mcps.data.filter((m) => linkedMcp.has(m.id)).length,
          total: mcps.data.length,
        })}
      </div>
      {mcps.data.map((m) => {
        const linked = linkedMcp.has(m.id);
        const bad = !mcpUsable(m);
        // ligada mas sem efeito: dá para desligar; desligada e sem uso possível: bloqueada
        const locked = !isOwner || (bad && !linked);
        return (
          <ConnRow
            key={m.id}
            icon={<Plug size={16} aria-hidden="true" />}
            name={m.name}
            on={linked}
            locked={locked}
            busy={saving}
            onToggle={() => toggleMcp(m)}
            sub={
              bad ? (
                m.oauthStatus === 'expired' ? (
                  <>
                    {t('connReconnectHint')}{' '}
                    <button
                      type="button"
                      className="ay-lnk"
                      onClick={() => onManage?.('mcps')}
                    >
                      {t('connReconnectLink')}
                    </button>
                    .
                  </>
                ) : (
                  t('connConnectHint')
                )
              ) : (
                (m.url ?? m.command ?? '')
              )
            }
            tags={
              <>
                <Tag tone="accent">
                  {m.transport === 'http'
                    ? `http · ${t(`mcpAuthLabel_${m.auth}`)}`
                    : 'stdio'}
                </Tag>
                {m.auth === 'oauth' &&
                  (m.oauthStatus === 'connected' ? (
                    <Tag tone="ok">{t('mcpStatusConnected')}</Tag>
                  ) : m.oauthStatus === 'expired' ? (
                    <Tag tone="warn">{t('mcpStatusExpired')}</Tag>
                  ) : (
                    <Tag tone="accent">
                      {t(
                        `mcpStatus${m.oauthStatus === 'pending' ? 'Pending' : 'Disconnected'}`,
                      )}
                    </Tag>
                  ))}
                <Tag tone={m.trusted ? 'ok' : 'warn'}>
                  {m.trusted ? t('mcpTrustedYes') : t('mcpTrustedNo')}
                </Tag>
              </>
            }
          />
        );
      })}
      <p className="ay-panel-hint">{t('connTrustedHelpMcp')}</p>
      <div className="ay-k">
        {t('connCliCount', { n: cliOn.length, total: clis.data.length })}
      </div>
      {clis.data.map((c) => {
        const linked = linkedCli.has(c.id);
        const bad = !cliUsable(c);
        const locked = !isOwner || (bad && !linked);
        return (
          <ConnRow
            key={c.id}
            icon={<SquareTerminal size={16} aria-hidden="true" />}
            name={c.name}
            on={linked}
            locked={locked}
            busy={saving}
            onToggle={() => toggleCli(c)}
            sub={
              bad ? t('connInstallHint', { command: c.command }) : c.description
            }
            tags={
              <>
                {c.availability === 'installed' ? (
                  <Tag tone="ok">{t('cliInstalled')}</Tag>
                ) : c.availability === 'missing' ? (
                  <Tag tone="danger">{t('cliMissing')}</Tag>
                ) : (
                  <Tag tone="accent">{t('cliUnknown')}</Tag>
                )}
                <Tag tone={c.trusted ? 'ok' : 'warn'}>
                  {c.trusted ? t('mcpTrustedYes') : t('mcpTrustedNo')}
                </Tag>
              </>
            }
          />
        );
      })}
      <p className="ay-panel-hint">{t('connTrustedHelpCli')}</p>
    </div>
  );
}
