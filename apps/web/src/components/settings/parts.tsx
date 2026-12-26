import {
  ChevronLeft,
  ChevronRight,
  LockKeyhole,
  TriangleAlert,
  X,
} from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Skeleton } from '../../ui/Skeleton';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Largura em que Configurações vira lista de seções → seção em tela cheia (wireframe 08). */
export const SETTINGS_MOBILE_QUERY = '(max-width: 767px)';

export function useSettingsMobile(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(SETTINGS_MOBILE_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(SETTINGS_MOBILE_QUERY).matches,
    () => false,
  );
}

/** Elemento onde o painel de edição se sobrepõe (a página de Configurações inteira). */
export const PanelSlotContext = createContext<HTMLElement | null>(null);

/** Painel aberto com alterações pendentes (trocar de linha pede confirmação). */
export const PanelDirtyContext = createContext<{ current: boolean } | null>(
  null,
);

/** Cabeçalho de seção: h1 + descrição + (no máximo) uma ação primária à direita. */
export function SectionHeader({
  id,
  title,
  description,
  action,
}: {
  id?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="ay-set-sh">
      <div>
        <h1 id={id}>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

export function GroupTitle({
  children,
  count,
}: {
  children: ReactNode;
  count?: number | undefined;
}) {
  return (
    <div className="ay-set-gt">
      {children}
      {count !== undefined && <span className="cnt">{`· ${count}`}</span>}
    </div>
  );
}

export function SettingsGroup({ children }: { children: ReactNode }) {
  return <div className="ay-set-grp">{children}</div>;
}

/** Linha de configuração: rótulo + descrição à esquerda, controle/valor à direita (mín. 60px). */
export function SettingsRow({
  label,
  hint,
  htmlFor,
  hintId,
  children,
}: {
  label: string;
  hint?: string;
  /** Quando informado, o rótulo vira um `<label>` real ligado ao controle. */
  htmlFor?: string;
  hintId?: string;
  children: ReactNode;
}) {
  return (
    <div className="ay-set-srow">
      <div className="l">
        {htmlFor ? (
          <label htmlFor={htmlFor}>
            <b>{label}</b>
          </label>
        ) : (
          <b>{label}</b>
        )}
        {hint && <small id={hintId}>{hint}</small>}
      </div>
      <div className="ctl">{children}</div>
    </div>
  );
}

export function OwnerStrip({ text }: { text: string }) {
  return (
    <div className="ay-strip warn ay-set-ownstrip" role="note">
      <LockKeyhole size={14} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function ErrorBar({
  text,
  onRetry,
  id,
}: {
  text: string;
  onRetry: () => void;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-set-errbar" role="alert">
      <span id={id}>
        <TriangleAlert size={14} aria-hidden="true" /> {text}
      </span>
      <Button size="sm" onClick={onRetry}>
        {t('retry')}
      </Button>
    </div>
  );
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  const { t } = useTranslation();
  return (
    <div
      className="ay-set-tbl"
      role="status"
      aria-busy="true"
      aria-label={t('loading')}
    >
      {Array.from({ length: rows }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: linhas de skeleton estáticas
        <div className="ay-set-lskel" key={i}>
          <Skeleton height={34} width={34} radius={10} />
          <div className="grow">
            <Skeleton height={13} width={`${40 + i * 8}%`} radius={7} />
            <Skeleton height={10} width={`${60 - i * 6}%`} radius={7} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Tabela: cabeçalho de colunas (some no celular) + linhas `ListRow`; `cols` = grid-template-columns. */
export function SetTable({
  cols,
  head,
  label,
  children,
}: {
  cols: string;
  head: string[];
  label: string;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: tabela em grid com linhas clicáveis
    <div
      className="ay-set-tbl"
      role="list"
      aria-label={label}
      style={{ '--cols': cols } as React.CSSProperties}
    >
      <div className="ay-set-thead" aria-hidden="true">
        {head.map((h) => (
          <span key={h}>{h}</span>
        ))}
        <span />
      </div>
      {children}
    </div>
  );
}

/** Linha clicável da tabela (`tabindex=0`, Enter/Espaço abrem o painel). */
export function ListRow({
  testId,
  picked,
  onOpen,
  children,
}: {
  testId: string;
  picked: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const guard = useContext(PanelDirtyContext);
  const [ask, setAsk] = useState(false);
  const open = () => {
    if (!picked && guard?.current) setAsk(true);
    else onOpen();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: linha de tabela em grid com controles aninhados
    <div
      role="listitem"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a linha inteira abre o painel (Enter/Espaço)
      tabIndex={0}
      data-testid={testId}
      className={`ay-set-lr${picked ? ' picked' : ''}`}
      onClick={open}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
    >
      {children}
      <span className="go" aria-hidden="true">
        <ChevronRight size={14} aria-hidden="true" />
      </span>
      {ask && (
        <Dialog
          title={t('settingsDiscardTitle')}
          message={t('settingsDiscardBody')}
          confirmLabel={t('agentDiscard')}
          danger
          onCancel={() => setAsk(false)}
          onConfirm={() => {
            setAsk(false);
            if (guard) guard.current = false;
            onOpen();
          }}
        />
      )}
    </div>
  );
}

/** Célula de nome: ícone + título + subtítulo. */
export function NameCell({
  icon,
  title,
  sub,
}: {
  icon: ReactNode;
  title: ReactNode;
  sub: string;
}) {
  return (
    <div className="c1">
      <span className="ico" aria-hidden="true">
        {icon}
      </span>
      <div className="m">
        <b>{title}</b>
        <small>{sub}</small>
      </div>
    </div>
  );
}

/**
 * Painel de edição sobreposto (editar = painel). Salvar/Descartar fixos no rodapé, ativos só com alteração;
 * fechar com alteração pede confirmação; somente leitura: `fieldset disabled`, faixa e só "Fechar".
 */
export function EditPanel({
  title,
  dirty,
  readOnly = false,
  busy = false,
  saveBlocked = false,
  onSave,
  onDiscard,
  onClose,
  danger,
  after,
  children,
}: {
  title: string;
  dirty: boolean;
  readOnly?: boolean;
  busy?: boolean;
  /** Impede salvar (ex.: campo obrigatório vazio) mesmo com alterações. */
  saveBlocked?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
  /** Zona de perigo (sempre no fim do corpo; oculta em somente leitura). */
  danger?: ReactNode;
  /** Conteúdo fora do `fieldset disabled` (ex.: expandir "Avançado" em somente leitura). */
  after?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const slot = useContext(PanelSlotContext);
  const guard = useContext(PanelDirtyContext);
  const [ask, setAsk] = useState(false);
  const box = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(
    typeof document === 'undefined' ? null : document.activeElement,
  );
  const requestClose = () => (dirty && !readOnly ? setAsk(true) : onClose());
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;

  useEffect(() => {
    if (guard) guard.current = dirty && !readOnly;
    return () => {
      if (guard) guard.current = false;
    };
  }, [guard, dirty, readOnly]);

  // foco inicial dentro do painel; ao fechar, devolve à linha de origem
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    (
      el.querySelector<HTMLElement>(
        '.eb input:not([disabled]),.eb textarea:not([disabled]),.eb select:not([disabled])',
      ) ?? el
    ).focus();
    const from = opener.current;
    return () => {
      if (from instanceof HTMLElement && from.isConnected) from.focus();
    };
  }, []);

  // Esc e Tab valem no documento inteiro enquanto o painel está aberto (sem Dialog por cima)
  useEffect(() => {
    const onDoc = (e: globalThis.KeyboardEvent) => {
      const el = box.current;
      if (!el || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (n) => getComputedStyle(n).display !== 'none',
      );
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        e.preventDefault();
        return;
      }
      const active = document.activeElement;
      if (!el.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onDoc);
    return () => document.removeEventListener('keydown', onDoc);
  }, []);
  const panel = (
    <aside
      className="ay-set-edit"
      data-testid="edit-panel"
      aria-label={title}
      tabIndex={-1}
      ref={box}
    >
      <div className="eh">
        <button
          type="button"
          className="ay-icon-btn eback"
          aria-label={t('settingsBack')}
          onClick={requestClose}
        >
          <ChevronLeft size={16} aria-hidden="true" />
        </button>
        <b>{title}</b>
        <button
          type="button"
          className="ay-icon-btn eclose"
          aria-label={t('settingsPanelClose')}
          onClick={requestClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="eb">
        {readOnly && (
          <div className="ay-strip warn" role="note">
            {t('settingsReadOnly')}
          </div>
        )}
        <fieldset disabled={readOnly} className="ay-set-fieldset">
          {children}
        </fieldset>
        {after}
        {!readOnly && danger}
      </div>
      <div className="ef">
        {readOnly ? (
          <Button onClick={onClose}>{t('close')}</Button>
        ) : (
          <>
            <Button
              variant="primary"
              loading={busy}
              disabled={!dirty || saveBlocked}
              onClick={onSave}
            >
              {t('agentSave')}
            </Button>
            <Button
              variant="ghost"
              disabled={!dirty || busy}
              onClick={onDiscard}
            >
              {t('agentDiscard')}
            </Button>
          </>
        )}
      </div>
      {ask && (
        <Dialog
          title={t('settingsDiscardTitle')}
          message={t('settingsDiscardBody')}
          confirmLabel={t('agentDiscard')}
          danger
          onCancel={() => setAsk(false)}
          onConfirm={() => {
            setAsk(false);
            onClose();
          }}
        />
      )}
    </aside>
  );
  return createPortal(panel, slot ?? document.body);
}

/** Assinatura estável de um rascunho (ignora os ids internos das linhas de segredo). */
export const draftSig = (d: unknown) =>
  JSON.stringify(d, (k, v) => (k === 'id' ? undefined : v));
