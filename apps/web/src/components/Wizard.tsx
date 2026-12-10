import {
  type FormEventHandler,
  type ReactNode,
  type RefObject,
  useId,
} from 'react';
import { Button } from '../ui/Button';

/** Uma etapa do assistente: nome curto (barra), título e ajuda da tela. */
export type WizardStep = { name: string; title: string; help: string };

/** Assistente em etapas: barra de progresso, área de rolagem e rodapé. Quem decide validação e envio é o chamador. */
export function Wizard({
  label,
  steps,
  step,
  countText,
  progressLabel,
  gotoLabel,
  onGoto,
  onSubmit,
  stepRef,
  scrollRef,
  blockedText,
  busy = false,
  last,
  labels,
  onCancel,
  onBack,
  onNext,
  children,
  aside,
}: {
  label: string;
  steps: WizardStep[];
  step: number;
  /** Ex.: "Etapa 2 de 4 · Destino". */
  countText: string;
  progressLabel: string;
  gotoLabel: (name: string) => string;
  onGoto: (i: number) => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  stepRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  blockedText?: string | null;
  busy?: boolean;
  last: boolean;
  labels: { cancel: string; back: string; next: string; submit: string };
  onCancel: () => void;
  onBack: () => void;
  onNext: () => void;
  children: ReactNode;
  /** Coluna fixa à esquerda (ex.: prévia), ao lado da etapa. */
  aside?: ReactNode;
}) {
  const headId = `${useId()}-step-h`;
  const current = steps[step];
  return (
    <form className="ay-wiz" aria-label={label} onSubmit={onSubmit} noValidate>
      <div className="ay-wiz-top">
        <p className="ay-wiz-count">{countText}</p>
        <ol className="ay-wiz-steps" aria-label={progressLabel}>
          {steps.map((s, i) => (
            <li
              key={s.name}
              className={i < step ? 'done' : i === step ? 'now' : ''}
              {...(i === step ? { 'aria-current': 'step' as const } : {})}
            >
              {i < step ? (
                <button
                  type="button"
                  aria-label={gotoLabel(s.name)}
                  onClick={() => onGoto(i)}
                >
                  <i />
                  <span>{s.name}</span>
                </button>
              ) : (
                <>
                  <i />
                  <span>{s.name}</span>
                </>
              )}
            </li>
          ))}
        </ol>
      </div>
      <div className={aside ? 'ay-wiz-body has-aside' : 'ay-wiz-body'}>
        {aside && <aside className="ay-wiz-aside">{aside}</aside>}
        <div className="ay-wiz-scroll" ref={scrollRef}>
          <section
            key={step}
            ref={stepRef}
            className="ay-wiz-step"
            aria-labelledby={headId}
          >
            <h3 id={headId} className="ay-wiz-step-title">
              {current?.title}
            </h3>
            <p className="ay-wiz-step-help">{current?.help}</p>
            {children}
          </section>
        </div>
      </div>
      <div className="ay-wiz-actions">
        {blockedText && <p className="ay-wiz-blocked">{blockedText}</p>}
        <div className="ay-wiz-btns">
          {step === 0 ? (
            <Button key="cancel" variant="ghost" onClick={onCancel}>
              {labels.cancel}
            </Button>
          ) : (
            <Button key="back" variant="ghost" onClick={onBack}>
              {labels.back}
            </Button>
          )}
          {last ? (
            <Button key="create" type="submit" variant="primary" loading={busy}>
              {labels.submit}
            </Button>
          ) : (
            <Button key="next" variant="primary" onClick={onNext}>
              {labels.next}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
