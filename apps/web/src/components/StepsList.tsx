import {
  Brain,
  Camera,
  Check,
  FileText,
  Mail,
  MessageSquareText,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { createContext, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type StepLine, stepLines } from '../chat/steps';
import type { StepDTO } from '../chat/types';
import { Tag } from '../ui/Tag';

export const iconFor = (name: string | null) => {
  switch (name) {
    case 'message_sent':
      return Mail;
    case 'final':
      return MessageSquareText;
    case 'delegate':
      return Users;
    case 'memory_updated':
    case 'team_memory_updated':
      return Brain;
    case 'skill_used':
      return Sparkles;
    case 'screenshot':
      return Camera;
    case 'Bash':
      return Terminal;
    case 'Read':
      return FileText;
    case 'Write':
    case 'Edit':
      return Pencil;
    case 'Glob':
    case 'Grep':
      return Search;
    default:
      return Wrench;
  }
};

export type EvidenceCtx = {
  orgId: string;
  /** Quem sabidamente vê o desktop (dono); `undefined` = desconhecido (o servidor decide). */
  canSeeDesktop?: boolean | undefined;
};
const EvidenceContext = createContext<EvidenceCtx | null>(null);
export const EvidenceProvider = EvidenceContext.Provider;

/** Passo `screenshot`: miniatura (R9). Desktop oculto, ou que falha ao carregar, vira só o aviso. */
function EvidenceLabel({ line }: { line: StepLine }) {
  const { t } = useTranslation();
  const ctx = useContext(EvidenceContext);
  const [failed, setFailed] = useState(false);
  const kind = line.data?.kind === 'desktop' ? 'desktop' : 'browser';
  const blocked =
    kind === 'desktop' &&
    (line.hidden || failed || ctx?.canSeeDesktop === false);
  return (
    <span className="ay-evidence">
      <span>{t(`evidenceLabel_${kind}`)}</span>
      {blocked ? (
        <small className="ay-panel-hint">{t('evidenceDesktopHidden')}</small>
      ) : (
        line.evidenceId &&
        ctx && (
          <img
            className="ay-evidence-img"
            src={`/api/orgs/${ctx.orgId}/runs/${line.runId}/evidence/${line.evidenceId}`}
            alt={t(`evidenceAlt_${kind}`)}
            loading="lazy"
            onError={() => setFailed(true)}
          />
        )
      )}
    </span>
  );
}

/** Passos da execução (R3): aberta enquanto roda, recolhida ("N passos") depois. */
export function StepsList({
  steps,
  active,
  onOpenChannel,
}: {
  steps: StepDTO[];
  active: boolean;
  /** Abre a conversa de destino de um passo `message_sent`. */
  onOpenChannel?: ((channelId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const lines = stepLines(steps);
  if (lines.length === 0) return null;
  return (
    <details className="ay-steps" open={active}>
      <summary>{t('stepsCount', { count: lines.length })}</summary>
      <ul>
        {lines.map((l) => {
          const Icon = iconFor(l.name);
          return (
            <li key={l.seq} className={l.ok === false ? 'bad' : undefined}>
              <Icon size={14} aria-hidden="true" />
              <span className="ay-step-text">
                <StepLabel line={l} onOpenChannel={onOpenChannel} />
              </span>
              <span className="ay-step-ok">
                {l.ok === true ? (
                  <Check size={14} aria-label={t('stepOk')} />
                ) : l.ok === false ? (
                  <X size={14} aria-label={t('stepFailed')} />
                ) : active ? (
                  <span
                    className="ay-step-spin"
                    role="img"
                    aria-label={t('stepRunning')}
                  />
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** Rótulo de um passo (delegação, envio, memória, captura, skill ou o resumo); usado também na linha do tempo. */
export function StepLabel({
  line: l,
  onOpenChannel,
}: {
  line: StepLine;
  onOpenChannel?: ((channelId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  if (l.kind === 'delegate' && l.agent)
    return <>{t('stepDelegated', { handle: l.agent, task: l.task ?? '' })}</>;
  if (l.kind === 'message_sent' && l.to)
    return (
      <SentLabel
        to={l.to}
        channelId={l.targetChannelId ?? null}
        onOpen={onOpenChannel}
      />
    );
  if (l.kind === 'memory_updated' || l.kind === 'team_memory_updated')
    return <MemoryLabel line={l} />;
  if (l.kind === 'screenshot') return <EvidenceLabel line={l} />;
  if (l.kind === 'skill_used') return <SkillLabel line={l} />;
  return <>{l.summary}</>;
}

const strOf = (v: unknown) => (typeof v === 'string' ? v : '');

/** "Atualizou a memória do agente/time" + modo e tamanho (o texto nunca vem no passo). */
function MemoryLabel({ line }: { line: StepLine }) {
  const { t } = useTranslation();
  const mode = strOf(line.data?.mode);
  const chars = line.data?.chars;
  return (
    <>
      <span>
        {t(
          line.kind === 'team_memory_updated'
            ? 'stepTeamMemoryUpdated'
            : 'stepMemoryUpdated',
        )}
      </span>
      {(mode === 'append' || mode === 'replace') && (
        <>
          {' · '}
          <span>{t(`stepMemoryMode_${mode}`)}</span>
        </>
      )}
      {typeof chars === 'number' && (
        <small>{` · ${t('stepMemoryChars', { count: chars })}`}</small>
      )}
    </>
  );
}

/** "Usou a skill `nome`" com selo "skill". */
function SkillLabel({ line }: { line: StepLine }) {
  const { t } = useTranslation();
  const name = strOf(line.data?.name);
  if (!name) return <>{line.summary}</>;
  return (
    <>
      {t('stepSkillUsed')} <code>{name}</code>
      <Tag tone="accent" className="step">
        {t('stepSkillTag')}
      </Tag>
    </>
  );
}

/** "Enviou para #geral" / "Enviou DM para Marina": o destino é um link para a conversa. */
export function SentLabel({
  to,
  channelId,
  onOpen,
  keyPrefix = 'step',
}: {
  to: string;
  channelId: string | null;
  onOpen?: ((channelId: string) => void) | undefined;
  keyPrefix?: 'step' | 'taskActivity';
}) {
  const { t } = useTranslation();
  const isChannel = to.startsWith('#');
  const label = to.replace(/^@/, '');
  const key = `${keyPrefix === 'step' ? 'stepSent' : 'taskActivitySent'}${isChannel ? 'Channel' : 'Dm'}`;
  const [before, after = ''] = t(key, { to: '\u0000' }).split('\u0000');
  return (
    <>
      {before}
      {channelId && onOpen ? (
        <button
          type="button"
          className="ay-lnk"
          onClick={() => onOpen(channelId)}
        >
          {isChannel ? to : label}
        </button>
      ) : (
        <b>{isChannel ? to : label}</b>
      )}
      {after}
    </>
  );
}
