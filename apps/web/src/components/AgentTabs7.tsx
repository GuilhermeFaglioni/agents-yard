import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Plus, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import {
  type AgentDTO,
  DEFAULT_TOOLS,
  type SkillDTO,
  type TeamDTO,
  TOOL_NAMES,
  type ToolName,
} from '../chat/types';
import {
  agentMemoryKey,
  agentSkillsKey,
  skillsKey,
  teamMemoryKey,
  teamSkillsKey,
} from '../skills/cache';
import { applyTeamEvent } from '../team/teamCache';
import { Button } from '../ui/Button';
import { Skeleton } from '../ui/Skeleton';
import { Switch } from '../ui/Switch';
import { Tag, type TagTone } from '../ui/Tag';
import { useToast } from '../ui/Toast';
import { AgentSkillModal } from './AgentSkillModal';
import { MemoryEditor } from './MemoryEditor';
import { NewSkillModal, type SkillPreset, SkillsEmpty } from './SkillsSettings';

const NO_APPROVAL: readonly ToolName[] = ['WebFetch', 'WebSearch'];
const NEEDS_APPROVAL: readonly ToolName[] = ['Write', 'Edit', 'Bash'];

const OwnerStrip = () => {
  const { t } = useTranslation();
  return (
    <div className="ay-strip warn" role="note">
      {t('ownerOnlyStrip')}
    </div>
  );
};

/** Aba "Ferramentas": chaves das 8 ferramentas; só o dono edita e cada troca salva na hora. */
export function AgentToolsTab({
  api,
  orgId,
  agent,
  isOwner,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const save = async (tools: ToolName[]) => {
    try {
      const saved = await api.updateAgent(orgId, agent.id, { tools });
      applyTeamEvent(qc, orgId, { type: 'agent.updated', agent: saved });
      toast.push({ tone: 'ok', text: t('toolsSaved') });
    } catch {
      toast.push({ tone: 'bad', text: t('toolsSaveFailed') });
    }
  };
  const has = (n: ToolName) => agent.tools.includes(n);
  return (
    <div>
      {!isOwner && <OwnerStrip />}
      <p className="ay-panel-hint">{t('toolsIntro', { name: agent.name })}</p>
      {TOOL_NAMES.map((n) => (
        <div className="ay-trow" key={n}>
          <div className="ay-trow-main">
            <code>{n}</code>
            <small>{t(`tool_${n}`)}</small>
            <div className="ay-tags">
              {NEEDS_APPROVAL.includes(n) && (
                <Tag tone="warn">{t('toolNeedsApproval')}</Tag>
              )}
              {NO_APPROVAL.includes(n) && (
                <Tag tone="accent">
                  <Globe size={14} aria-hidden="true" /> {t('toolNoApproval')}
                </Tag>
              )}
            </div>
          </div>
          <Switch
            label={n}
            checked={has(n)}
            disabled={!isOwner}
            onChange={(on) =>
              void save(TOOL_NAMES.filter((x) => (x === n ? on : has(x))))
            }
          />
        </div>
      ))}
      <p className="ay-panel-hint">{t('toolsWebNote')}</p>
      <p className="ay-panel-hint">{t('toolsVerifyNote')}</p>
      {isOwner && (
        <Button variant="ghost" onClick={() => void save([...DEFAULT_TOOLS])}>
          {t('toolsRestore')}
        </Button>
      )}
    </div>
  );
}

/** Aba "Memória" do agente: membro lê, dono edita/limpa. */
export function AgentMemoryTab({
  api,
  orgId,
  agent,
  isOwner,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: agentMemoryKey(orgId, agent.id),
    queryFn: () => api.agentMemory(orgId, agent.id),
  });
  if (q.isError) return <p className="ay-error">{t('memoryLoadFailed')}</p>;
  if (q.data === undefined) return <Skeleton height={160} radius={10} />;
  return (
    <div>
      {!isOwner && <OwnerStrip />}
      <MemoryEditor
        value={q.data}
        canEdit={isOwner}
        hint={t('memoryHintAgent')}
        onSave={async (text) => {
          try {
            const saved = await api.setAgentMemory(orgId, agent.id, text);
            qc.setQueryData(agentMemoryKey(orgId, agent.id), saved);
            toast.push({
              tone: 'ok',
              text: t(text === '' ? 'memoryCleared' : 'memorySaved'),
            });
          } catch (e) {
            toast.push({ tone: 'bad', text: t('memorySaveFailed') });
            throw e;
          }
        }}
      />
    </div>
  );
}

/** Aba "Memória" do time: qualquer membro da org edita. */
export function TeamMemoryTab({
  api,
  orgId,
  team,
}: {
  api: ChatApi;
  orgId: string;
  team: TeamDTO;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: teamMemoryKey(orgId, team.id),
    queryFn: () => api.teamMemory(orgId, team.id),
  });
  if (q.isError) return <p className="ay-error">{t('memoryLoadFailed')}</p>;
  if (q.data === undefined) return <Skeleton height={160} radius={10} />;
  return (
    <MemoryEditor
      value={q.data}
      canEdit
      hint={t('memoryHintTeam')}
      onSave={async (text) => {
        try {
          const saved = await api.setTeamMemory(orgId, team.id, text);
          qc.setQueryData(teamMemoryKey(orgId, team.id), saved);
          toast.push({
            tone: 'ok',
            text: t(text === '' ? 'memoryCleared' : 'memorySaved'),
          });
        } catch (e) {
          toast.push({ tone: 'bad', text: t('memorySaveFailed') });
          throw e;
        }
      }}
    />
  );
}

type RowState = {
  on: boolean;
  /** Chave bloqueada: o escopo da skill decide, não esta tela. */
  locked: boolean;
  tag: string;
  tone: TagTone;
};

function SkillRow({
  skill,
  state,
  onToggle,
}: {
  skill: SkillDTO;
  state: RowState;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const n = skill.fileNames.length;
  return (
    <div className="ay-trow">
      <span className="ay-ico" aria-hidden="true">
        <Sparkles size={16} aria-hidden="true" />
      </span>
      <div className="ay-trow-main">
        <code>{skill.name}</code>
        <small>{skill.whenToUse}</small>
        <div className="ay-tags">
          <Tag tone={state.tone}>{state.tag}</Tag>
          <Tag tone="accent">
            {n ? t('skillFilesCount', { count: n }) : t('skillNoFiles')}
          </Tag>
        </div>
      </div>
      {skill.scope === 'agents' && (
        <span className="ay-hint-sm">
          {t('skillAgentsCount', { count: skill.agentIds.length })}
        </span>
      )}
      <button
        type="button"
        role="switch"
        className="ay-switch"
        aria-label={skill.name}
        aria-checked={state.on}
        aria-disabled={state.locked || undefined}
        onClick={() => {
          if (!state.locked) onToggle();
        }}
      />
    </div>
  );
}

/** Lista comum das abas Skills (agente e time): todas as skills, as em vigor ligadas, o escopo manda. */
function SkillsList({
  api,
  orgId,
  kind,
  subjectId,
  isOwner,
  effectiveKey,
  loadEffective,
  stateOf,
  intro,
  foot,
  warning,
  preset,
  onManageSkills,
}: {
  api: ChatApi;
  orgId: string;
  kind: 'agents' | 'teams';
  subjectId: string;
  isOwner: boolean;
  /** Consulta das skills em vigor: vive aqui (um observador só) para não ler resultado velho de outro componente. */
  effectiveKey: readonly unknown[];
  loadEffective: () => Promise<SkillDTO[]>;
  stateOf: (s: SkillDTO, on: boolean) => RowState;
  intro: string;
  foot: string;
  warning?: string | null;
  /** Agente/time desta aba: o modal "Nova skill" abre com esse destino marcado. */
  preset: SkillPreset;
  onManageSkills?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const all = useQuery({
    queryKey: skillsKey(orgId),
    queryFn: () => api.skills(orgId),
  });
  const effective = useQuery({
    queryKey: effectiveKey,
    queryFn: loadEffective,
  });
  if (all.isError || effective.isError)
    return (
      <div>
        <p className="ay-error">{t('skillsLoadFailed')}</p>
        <Button
          variant="secondary"
          onClick={() => {
            if (all.isError) void all.refetch();
            if (effective.isError) void effective.refetch();
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  if (!all.data || !effective.data)
    return <Skeleton height={120} radius={10} />;
  const on = new Set(effective.data.map((s) => s.id));
  const toggle = async (s: SkillDTO) => {
    const list = kind === 'agents' ? s.agentIds : s.teamIds;
    const next = list.includes(subjectId)
      ? list.filter((x) => x !== subjectId)
      : [...list, subjectId];
    // o servidor recusa lista vazia (400) em `PUT /agents` e em `PUT /targets`: o escopo exige ao menos um destino
    if (next.length === 0) {
      toast.push({ tone: 'neutral', text: t('skillLastTarget') });
      return;
    }
    try {
      if (kind === 'agents') await api.setSkillAgents(orgId, s.id, next);
      else
        await api.setSkillTargets(orgId, s.id, {
          scope: kind,
          teamIds: next,
          agentIds: [],
        });
      for (const key of ['skills', 'agentSkills', 'teamSkills'])
        void qc.invalidateQueries({ queryKey: [key, orgId] });
    } catch {
      toast.push({ tone: 'bad', text: t('skillTargetsFailed') });
    }
  };
  const modal =
    creating &&
    (kind === 'agents' ? (
      <AgentSkillModal
        api={api}
        orgId={orgId}
        agentId={subjectId}
        agentName={preset.name}
        onClose={() => setCreating(false)}
      />
    ) : (
      <NewSkillModal
        api={api}
        orgId={orgId}
        preset={preset}
        onClose={() => setCreating(false)}
      />
    ));
  if (all.data.length === 0)
    return (
      <div>
        <SkillsEmpty isOwner={isOwner} onCreate={() => setCreating(true)} />
        {modal}
      </div>
    );
  return (
    <div>
      <div className="ay-skbar">
        {isOwner && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus size={14} aria-hidden="true" /> {t('skillNew')}
          </Button>
        )}
        <a
          className="ay-lnk"
          href="/settings?tab=skills"
          onClick={(e) => {
            if (!onManageSkills) return;
            e.preventDefault();
            onManageSkills();
          }}
        >
          {t(isOwner ? 'skillsManage' : 'skillsViewAll')}
        </a>
      </div>
      {!isOwner && <OwnerStrip />}
      <p className="ay-panel-hint">{intro}</p>
      {warning && (
        <div className="ay-strip warn" role="note">
          <TriangleAlert size={14} aria-hidden="true" /> {warning}
        </div>
      )}
      <div className="ay-k">
        {t('skillsCount', { n: on.size, total: all.data.length })}
      </div>
      {all.data.map((s) => {
        const st = stateOf(s, on.has(s.id));
        return (
          <SkillRow
            key={s.id}
            skill={s}
            state={{ ...st, locked: st.locked || !isOwner }}
            onToggle={() => void toggle(s)}
          />
        );
      })}
      <p className="ay-panel-hint">{foot}</p>
      {modal}
    </div>
  );
}

/** Aba "Skills" do agente: as em vigor e a origem de cada uma; só o escopo "Agentes" liga/desliga aqui. */
export function AgentSkillsTab({
  api,
  orgId,
  agent,
  isOwner,
  onManageSkills,
}: {
  api: ChatApi;
  orgId: string;
  agent: AgentDTO;
  isOwner: boolean;
  onManageSkills?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <SkillsList
      preset={{ scope: 'agents', id: agent.id, name: agent.name }}
      onManageSkills={onManageSkills}
      api={api}
      orgId={orgId}
      kind="agents"
      subjectId={agent.id}
      isOwner={isOwner}
      effectiveKey={agentSkillsKey(orgId, agent.id)}
      loadEffective={() => api.agentSkills(orgId, agent.id)}
      intro={t('skillsIntro')}
      foot={t('skillsFootAgent')}
      warning={agent.tools.includes('Read') ? null : t('skillsReadOff')}
      stateOf={(s, on) => {
        if (s.scope === 'workspace')
          return {
            on,
            locked: true,
            tag: t('skillScopeWorkspace'),
            tone: 'info',
          };
        if (s.scope === 'teams') {
          const via = agent.teams.find((x) => s.teamIds.includes(x.id));
          return via
            ? {
                on,
                locked: true,
                tag: t('skillViaTeam', { team: via.name }),
                tone: 'info',
              }
            : {
                on: false,
                locked: true,
                tag: t('skillLockedTeams'),
                tone: 'accent',
              };
        }
        return {
          on,
          locked: false,
          tag: t(on ? 'skillOnAgent' : 'skillScopeAgents'),
          tone: on ? 'info' : 'accent',
        };
      }}
    />
  );
}

/** Aba "Skills" do time: as do workspace e do escopo "Times"; só este escopo liga/desliga aqui. */
export function TeamSkillsTab({
  api,
  orgId,
  team,
  isOwner,
  onManageSkills,
}: {
  api: ChatApi;
  orgId: string;
  team: TeamDTO;
  isOwner: boolean;
  onManageSkills?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  return (
    <SkillsList
      preset={{ scope: 'teams', id: team.id, name: team.name }}
      onManageSkills={onManageSkills}
      api={api}
      orgId={orgId}
      kind="teams"
      subjectId={team.id}
      isOwner={isOwner}
      effectiveKey={teamSkillsKey(orgId, team.id)}
      loadEffective={() => api.teamSkills(orgId, team.id)}
      intro={t('skillsIntroTeam', { count: team.members.length })}
      foot={t('skillsFootTeam')}
      stateOf={(s, on) => {
        if (s.scope === 'workspace')
          return {
            on,
            locked: true,
            tag: t('skillScopeWorkspace'),
            tone: 'info',
          };
        if (s.scope === 'agents')
          return {
            on: false,
            locked: true,
            tag: t('skillLockedAgents'),
            tone: 'accent',
          };
        return {
          on,
          locked: false,
          tag: t(on ? 'skillOnTeam' : 'skillScopeTeams'),
          tone: on ? 'info' : 'accent',
        };
      }}
    />
  );
}
