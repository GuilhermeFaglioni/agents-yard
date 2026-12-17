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
type ToastItem = ToastInput & { id: number; leaving?: boolean };
type ToastApi = { push: (t: ToastInput) => void };

const noop: ToastApi = { push: () => {} };
const Ctx = createContext<ToastApi>(noop);
export const useToast = () => useContext(Ctx);

export const TOAST_MS = 5000;
/** Saída animada: começa este tanto antes do fim (igual a --ay-dur-exit); o total visível segue TOAST_MS. */
export const TOAST_EXIT_MS = 160;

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
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>[]>());
  const dismiss = useCallback((id: number) => {
    for (const tm of timers.current.get(id) ?? []) clearTimeout(tm);
    timers.current.delete(id);
    setItems((cur) => cur.filter((x) => x.id !== id));
  }, []);
  const push = useCallback(
    (input: ToastInput) => {
      const id = ++next.current;
      setItems((cur) => [...cur, { ...input, id }]);
      const leave = () =>
        setItems((cur) =>
          cur.map((x) => (x.id === id ? { ...x, leaving: true } : x)),
        );
      timers.current.set(id, [
        setTimeout(leave, Math.max(0, duration - TOAST_EXIT_MS)),
        setTimeout(() => dismiss(id), duration),
      ]);
    },
    [duration, dismiss],
  );
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const list of all.values()) for (const tm of list) clearTimeout(tm);
    };
  }, []);
  const api = useMemo(() => ({ push }), [push]);
  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="ay-toasts" role="status" aria-live="polite">
        {items.map((it) => (
          <div
            key={it.id}
            className={`ay-toast ${it.tone ?? 'neutral'}${it.leaving ? ' leaving' : ''}`}
          >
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
