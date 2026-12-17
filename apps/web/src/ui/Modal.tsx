import { X } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Modal centrado (README §5): portal no body (visível mesmo com a lista rolada), scrim com blur,
 * foco preso, Esc/clique fora fecham, foco devolvido a quem abriu.
 */
export function Modal({
  title,
  onClose,
  children,
  size = 'md',
  role = 'dialog',
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'sm' | 'md' | 'wide';
  role?: 'dialog' | 'alertdialog';
  /** Classe extra na caixa (ex.: assistente em etapas). */
  className?: string;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const close = useRef(onClose);
  close.current = onClose;

  // foco inicial: [autofocus] > primeiro campo > primeiro foco > a própria caixa
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const target =
      el.querySelector<HTMLElement>('[autofocus]') ??
      el.querySelector<HTMLElement>(
        'input:not([disabled]),textarea:not([disabled]),select:not([disabled])',
      ) ??
      el.querySelector<HTMLElement>(FOCUSABLE) ??
      el;
    target.focus();
    const from = opener.current;
    return () => {
      if (from instanceof HTMLElement) from.focus();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close.current();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = [
      ...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
    ];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      e.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === box.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: o scrim só captura o clique fora; teclado = Esc no diálogo
    <div
      className="ay-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close.current();
      }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Esc e Tab (foco preso) no diálogo */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: role dinâmico (dialog/alertdialog) aceita aria-modal */}
      <div
        ref={box}
        className={`ay-modal ${size}${className ? ` ${className}` : ''}`}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="ay-modal-head">
          <h3 id={titleId}>{title}</h3>
          <button
            type="button"
            className="ay-icon-btn"
            aria-label={t('close')}
            onClick={() => close.current()}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="ay-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
