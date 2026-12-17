import type { CSSProperties, ReactNode } from 'react';

/**
 * Linha de paradas (assinatura do mundo "A Linha", DESIGN.md): o progresso é um percurso com paradas e um
 * terminal. Decorativa (`aria-hidden`): o valor legível fica no texto ou no campo ao lado.
 */
export function StopLine({
  progress,
  done = false,
  stops = [25, 50, 75],
  className,
}: {
  progress: number;
  done?: boolean;
  stops?: number[];
  className?: string;
}) {
  const p = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <span
      className={className ? `ay-line ${className}` : 'ay-line'}
      data-state={done ? 'done' : 'active'}
      style={{ '--p': p } as CSSProperties}
      aria-hidden="true"
    >
      <i className="ay-line-fill" />
      {stops.map((s) => (
        <i key={s} className="ay-line-stop" style={{ left: `${s}%` }} />
      ))}
      <i className="ay-line-end" />
      <i className="ay-line-here" />
    </span>
  );
}

export type Risk = 'low' | 'medium' | 'high';

/** Sinal de risco: ícone + rótulo + cor (nunca só cor). O ícone vem de quem usa. */
export function RiskSignal({
  risk,
  label,
  icon,
}: {
  risk: Risk;
  label: string;
  icon?: ReactNode;
}) {
  return (
    <span className="ay-risk" data-risk={risk}>
      {icon}
      {label}
    </span>
  );
}
