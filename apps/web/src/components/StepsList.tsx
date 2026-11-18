import {
  Check,
  FileText,
  Mail,
  MessageSquareText,
  Pencil,
  Search,
  Terminal,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { stepLines } from '../chat/steps';
import type { StepDTO } from '../chat/types';

const iconFor = (name: string | null) => {
  switch (name) {
    case 'message_sent':
      return Mail;
    case 'final':
      return MessageSquareText;
    case 'delegate':
      return Users;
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
                {l.kind === 'delegate' && l.agent ? (
                  t('stepDelegated', { handle: l.agent, task: l.task ?? '' })
                ) : l.kind === 'message_sent' && l.to ? (
                  <SentLabel
                    to={l.to}
                    channelId={l.targetChannelId ?? null}
                    onOpen={onOpenChannel}
                  />
                ) : (
                  l.summary
                )}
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
