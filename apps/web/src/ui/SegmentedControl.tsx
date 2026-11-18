import { type KeyboardEvent, useRef } from 'react';

export type SegmentItem = { id: string; label: string };

/** Controle segmentado com "thumb" deslizante; abas acessíveis (role=tablist, setas, tabindex móvel). */
export function SegmentedControl({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix = 'seg',
}: {
  items: SegmentItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  /** Gera ids `${idPrefix}-tab-${id}` / aria-controls `${idPrefix}-view-${id}`. */
  idPrefix?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const index = Math.max(
    0,
    items.findIndex((i) => i.id === value),
  );
  const move = (e: KeyboardEvent, to: number) => {
    e.preventDefault();
    const next = items[(to + items.length) % items.length];
    if (!next) return;
    onChange(next.id);
    refs.current[(to + items.length) % items.length]?.focus();
  };
  return (
    <div
      className="ay-seg"
      role="tablist"
      aria-label={ariaLabel}
      style={{ '--n': items.length, '--i': index } as React.CSSProperties}
    >
      <span className="ay-seg-thumb" aria-hidden="true" />
      {items.map((it, i) => (
        <button
          key={it.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${it.id}`}
          aria-selected={it.id === value}
          aria-controls={`${idPrefix}-view-${it.id}`}
          tabIndex={it.id === value ? 0 : -1}
          className={it.id === value ? 'on' : ''}
          onClick={() => onChange(it.id)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') move(e, i + 1);
            else if (e.key === 'ArrowLeft') move(e, i - 1);
            else if (e.key === 'Home') move(e, 0);
            else if (e.key === 'End') move(e, items.length - 1);
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
