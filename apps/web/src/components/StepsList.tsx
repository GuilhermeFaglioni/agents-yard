import {
  Check,
  FileText,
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
}: {
  steps: StepDTO[];
  active: boolean;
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
                {l.kind === 'delegate' && l.agent
                  ? t('stepDelegated', { handle: l.agent, task: l.task ?? '' })
                  : l.summary}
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
