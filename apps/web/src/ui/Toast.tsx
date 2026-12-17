import { X } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

export type ToastInput = {
  tone?: 'ok' | 'bad' | 'neutral';
  text: string;
  /** Avatar do remetente (toast de DM). */
  lead?: ReactNode;
  action?: { label: string; onClick: () => void };
};
type ToastItem = ToastInput & { id: number };
type ToastApi = { push: (t: ToastInput) => void };

const noop: ToastApi = { push: () => {} };
const Ctx = createContext<ToastApi>(noop);
export const useToast = () => useContext(Ctx);

export const TOAST_MS = 5000;

/** Toasts no canto inferior direito: somem em 5 s, não bloqueiam (README §5/§7). */
export function ToastProvider({
  children,
  duration = TOAST_MS,
}: {
  children: ReactNode;
  duration?: number;
}) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismiss = useCallback((id: number) => {
    const tm = timers.current.get(id);
    if (tm) clearTimeout(tm);
    timers.current.delete(id);
    setItems((cur) => cur.filter((x) => x.id !== id));
  }, []);
  const push = useCallback(
    (input: ToastInput) => {
      const id = ++next.current;
      setItems((cur) => [...cur, { ...input, id }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), duration),
      );
    },
    [duration, dismiss],
  );
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const tm of all.values()) clearTimeout(tm);
    };
  }, []);
  const api = useMemo(() => ({ push }), [push]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="ay-toasts" role="status" aria-live="polite">
        {items.map((it) => (
          <div key={it.id} className={`ay-toast ${it.tone ?? 'neutral'}`}>
            {it.lead}
            <span>{it.text}</span>
            {it.action && (
              <button
                type="button"
                className="ay-toast-action"
                onClick={() => {
                  it.action?.onClick();
                  dismiss(it.id);
                }}
              >
                {it.action.label}
              </button>
            )}
            <button
              type="button"
              className="ay-icon-btn sm"
              aria-label={t('close')}
              onClick={() => dismiss(it.id)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
