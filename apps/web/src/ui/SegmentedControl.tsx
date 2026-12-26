import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { useWheelScrollX } from './useWheelScrollX';

export type SegmentItem = { id: string; label: string };

/** Controle segmentado com "thumb" deslizante; abas acessíveis (role=tablist, setas, tabindex móvel). */
export function SegmentedControl({
  items,
  value,
  onChange,
  ariaLabel,
  idPrefix = 'seg',
  scrollable = false,
}: {
  items: SegmentItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  /** Gera ids `${idPrefix}-tab-${id}` / aria-controls `${idPrefix}-view-${id}`. */
  idPrefix?: string;
  /** Muitas abas: rola na horizontal; o thumb segue a aba medida e a ativa fica visível. */
  scrollable?: boolean;
}) {
  const [box, setBox] = useState({ x: 0, w: 0 });
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  // Sem touchpad, a roda do mouse rola as abas na horizontal.
  useWheelScrollX(listRef, scrollable);
  const index = Math.max(
    0,
    items.findIndex((i) => i.id === value),
  );
  // O thumb segue a aba ativa medida (não a divisão igual): as abas têm larguras
  // diferentes por causa do texto, e a medida mantém thumb e aba alinhados.
  // biome-ignore lint/correctness/useExhaustiveDependencies: items.length refaz a medida e observa os botões novos quando a lista muda.
  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[index];
      if (!el) return;
      setBox((b) =>
        b.x === el.offsetLeft && b.w === el.offsetWidth
          ? b
          : { x: el.offsetLeft, w: el.offsetWidth },
      );
    };
    measure();
    const el = refs.current[index];
    if (scrollable && el) {
      // Ajusta só o scroll do próprio controle (scrollIntoView rolaria também a folha do shell).
      const scroller = el.parentElement;
      if (scroller && scroller.scrollWidth > scroller.clientWidth) {
        const left = el.offsetLeft;
        const right = left + el.offsetWidth;
        if (left < scroller.scrollLeft) scroller.scrollLeft = left;
        else if (right > scroller.scrollLeft + scroller.clientWidth)
          scroller.scrollLeft = right - scroller.clientWidth;
      }
    }
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    for (const b of refs.current) if (b) ro.observe(b);
    return () => ro.disconnect();
  }, [scrollable, index, items.length]);
  const move = (e: KeyboardEvent, to: number) => {
    e.preventDefault();
    const next = items[(to + items.length) % items.length];
    if (!next) return;
    onChange(next.id);
    refs.current[(to + items.length) % items.length]?.focus();
  };
  return (
    <div
      ref={listRef}
      className={scrollable ? 'ay-seg sc' : 'ay-seg'}
      role="tablist"
      aria-label={ariaLabel}
      style={
        {
          '--n': items.length,
          '--i': index,
          '--tx': `${box.x}px`,
          '--tw': `${box.w}px`,
        } as React.CSSProperties
      }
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
