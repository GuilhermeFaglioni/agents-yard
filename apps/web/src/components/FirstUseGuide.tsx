import { Check } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../ui/Button';

const storageKey = (orgId: string) => `ay.onboarding.dismissed.${orgId}`;

function readDismissed(orgId: string): boolean {
  try {
    return localStorage.getItem(storageKey(orgId)) === '1';
  } catch {
    return false;
  }
}

type Stop = {
  n: number;
  done: boolean;
  title: string;
  body: string;
  action?: { label: string; onClick: () => void } | undefined;
};

/**
 * GUI-27: cartão "Primeiros passos" (linha com 4 paradas: agente, canal com @, tarefa, aprovação).
 * Só a parada 1 tem progresso detectável (há agentes); a atual é a primeira não feita. Dispensar grava
 * `ay.onboarding.dismissed.<orgId>` no `localStorage`. Quem decide quando mostrar é a página.
 */
export function FirstUseGuide({
  orgId,
  hasAgents,
  isOwner,
  onChooseTemplate,
  onOpenChannels,
  onOpenTasks,
}: {
  orgId: string;
  hasAgents: boolean;
  isOwner: boolean;
  onChooseTemplate: () => void;
  onOpenChannels?: (() => void) | undefined;
  onOpenTasks?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const [dismissed, setDismissed] = useState(() => readDismissed(orgId));
  if (dismissed) return null;

  const stops: Stop[] = [
    {
      n: 1,
      done: hasAgents,
      title: t('guideStep1Title'),
      body: t(isOwner ? 'guideStep1Body' : 'guideStep1Member'),
      action: isOwner
        ? { label: t('guideStep1Action'), onClick: onChooseTemplate }
        : undefined,
    },
    {
      n: 2,
      done: false,
      title: t('guideStep2Title'),
      body: t('guideStep2Body'),
      action: onOpenChannels
        ? { label: t('guideStep2Action'), onClick: onOpenChannels }
        : undefined,
    },
    {
      n: 3,
      done: false,
      title: t('guideStep3Title'),
      body: t('guideStep3Body'),
      action: onOpenTasks
        ? { label: t('guideStep3Action'), onClick: onOpenTasks }
        : undefined,
    },
    {
      n: 4,
      done: false,
      title: t('guideStep4Title'),
      body: t('guideStep4Body'),
      action: onOpenChannels
        ? { label: t('guideStep4Action'), onClick: onOpenChannels }
        : undefined,
    },
  ];
  const current = stops.find((s) => !s.done)?.n;

  const dismiss = () => {
    try {
      localStorage.setItem(storageKey(orgId), '1');
    } catch {
      // sem armazenamento (modo privado): esconde só nesta sessão
    }
    setDismissed(true);
  };

  return (
    <section className="ay-guide" aria-labelledby={titleId}>
      <header className="ay-guide-head">
        <div>
          <h3 id={titleId}>{t('guideTitle')}</h3>
          <p>{t('guideHelp')}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={dismiss}>
          {t('guideDismiss')}
        </Button>
      </header>
      <ol className="ay-guide-stops" aria-label={t('guideStopsLabel')}>
        {stops.map((s) => {
          const here = s.n === current;
          return (
            <li
              key={s.n}
              className="ay-guide-stop"
              data-state={s.done ? 'done' : here ? 'here' : 'next'}
              aria-current={here ? 'step' : undefined}
            >
              <span className="ay-guide-dot" aria-hidden="true">
                {s.done ? <Check size={14} /> : s.n}
              </span>
              <div className="ay-guide-body">
                <h4>{s.title}</h4>
                {s.done && (
                  <span className="ay-guide-tag">{t('guideDone')}</span>
                )}
                {here && (
                  <span className="ay-guide-tag here">{t('guideHere')}</span>
                )}
                <p>{s.body}</p>
                {s.action && !s.done && (
                  <Button
                    size="sm"
                    variant={here ? 'primary' : 'secondary'}
                    onClick={s.action.onClick}
                  >
                    {s.action.label}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
