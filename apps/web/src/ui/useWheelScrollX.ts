import { type RefObject, useEffect } from 'react';

/**
 * Faixa com rolagem horizontal e barra escondida: sem touchpad, a roda do mouse (vertical)
 * não rolaria nada. Converte a roda vertical em rolagem horizontal enquanto houver para onde ir;
 * nas pontas deixa o evento seguir e a página rola normalmente.
 */
export function wheelToScrollLeft(
  el: Pick<HTMLElement, 'scrollLeft' | 'scrollWidth' | 'clientWidth'>,
  e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
): boolean {
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.shiftKey) return false;
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 0) return false;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
  const delta = (e.deltaY || e.deltaX) * unit;
  const next = Math.min(max, Math.max(0, el.scrollLeft + delta));
  if (next === el.scrollLeft) return false;
  el.scrollLeft = next;
  return true;
}

export function useWheelScrollX(
  ref: RefObject<HTMLElement | null>,
  enabled = true,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const onWheel = (e: WheelEvent) => {
      if (wheelToScrollLeft(el, e)) e.preventDefault();
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, enabled]);
}
