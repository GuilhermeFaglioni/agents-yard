import { Menu, PanelRight, X } from 'lucide-react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { drawerInert, MOBILE_QUERY } from '../lib/drawer';
import { SegmentedControl, type SegmentItem } from '../ui/SegmentedControl';
import {
  panelOpenKey,
  panelTabKey,
  railKey,
  readBool,
  readString,
  writeBool,
  writeString,
} from './prefs';

type PanelCtx = {
  userId: string;
  /** Preferência do usuário (lembrada). */
  open: boolean;
  setOpen: (open: boolean) => void;
  /** Abre/fecha sem gravar a preferência (a página decide o estado inicial). */
  setOpenTransient: (open: boolean) => void;
  /** Volta ao estado salvo (ao sair de uma página que o sobrescreveu). */
  restoreOpen: () => void;
  toggle: () => void;
  /** Painel ampliado (560px): estado de sessão, a página decide quando oferecer. */
  wide: boolean;
  setWide: (wide: boolean) => void;
  /** A página atual renderiza um `SidePanel`? */
  hasPanel: boolean;
  setHasPanel: (has: boolean) => void;
  slot: HTMLElement | null;
};

const Ctx = createContext<PanelCtx | null>(null);
const usePanelCtx = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('SidePanel/PanelToggle exigem o AppShell');
  return c;
};

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * Esqueleto do app (README §4): lateral (264px / 68px recolhida) + folha com conteúdo e painel direito (360px).
 * A janela nunca rola; cada região rola sozinha. `[` alterna a lateral; ⌘K/Ctrl+K abre a busca.
 */
const isNarrowViewport = () =>
  typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;

export function AppShell({
  userId,
  sidebar,
  onOpenPalette,
  banner,
  children,
}: {
  userId: string;
  sidebar: (ctx: {
    rail: boolean;
    toggleRail: () => void;
    isMobile: boolean;
    closeDrawer: () => void;
  }) => ReactNode;
  onOpenPalette: () => void;
  /** Faixa fixa no topo de toda tela (ex.: barra do desktop); vem antes de tudo no foco. */
  banner?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [rail, setRail] = useState(() => readBool(railKey(userId), false));
  // Em tela estreita o painel não abre sozinho: ele cobriria a conversa inteira.
  const [open, setOpenState] = useState(
    () => readBool(panelOpenKey(userId), true) && !isNarrowViewport(),
  );
  const [hasPanel, setHasPanel] = useState(false);
  const [wide, setWide] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [drawer, setDrawer] = useState(false);
  const isMobile = useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE_QUERY);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
    () => false,
  );

  const toggleRail = useCallback(
    () =>
      setRail((r) => {
        writeBool(railKey(userId), !r);
        return !r;
      }),
    [userId],
  );
  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      writeBool(panelOpenKey(userId), next);
    },
    [userId],
  );
  const setOpenTransient = useCallback(
    (next: boolean) => setOpenState(next),
    [],
  );
  const restoreOpen = useCallback(
    () =>
      setOpenState(readBool(panelOpenKey(userId), true) && !isNarrowViewport()),
    [userId],
  );
  const toggle = useCallback(() => setOpen(!open), [open, setOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onOpenPalette();
      } else if (
        e.key === '[' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isTyping(e.target)
      )
        toggleRail();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onOpenPalette, toggleRail]);

  const ctx = useMemo<PanelCtx>(
    () => ({
      userId,
      open,
      setOpen,
      setOpenTransient,
      restoreOpen,
      toggle,
      wide,
      setWide,
      hasPanel,
      setHasPanel,
      slot,
    }),
    [
      userId,
      open,
      setOpen,
      setOpenTransient,
      restoreOpen,
      toggle,
      wide,
      hasPanel,
      slot,
    ],
  );

  return (
    <Ctx.Provider value={ctx}>
      <div
        className="ay-app"
        data-rail={rail && !isMobile}
        data-panel={open && hasPanel}
        data-wide={wide && hasPanel}
        data-drawer={drawer}
      >
        <nav
          className="ay-sb"
          id="ay-drawer"
          aria-label={t('channelsNav')}
          inert={drawerInert(isMobile, drawer)}
        >
          {sidebar({
            rail: rail && !isMobile,
            toggleRail,
            isMobile,
            closeDrawer: () => setDrawer(false),
          })}
        </nav>
        <button
          type="button"
          className="ay-scrim-drawer"
          aria-label={t('closeMenu')}
          tabIndex={drawer ? 0 : -1}
          onClick={() => setDrawer(false)}
        />
        <div className="ay-sheet">
          <main className="ay-main">
            {banner}
            <div className="ay-topbar">
              <button
                type="button"
                className="ay-icon-btn ay-menu-btn"
                aria-expanded={drawer}
                aria-controls="ay-drawer"
                aria-label={t('openMenu')}
                onClick={() => setDrawer(true)}
              >
                <Menu size={20} aria-hidden="true" />
              </button>
              <span className="ay-logo" aria-hidden="true">
                Y
              </span>
            </div>
            {children}
          </main>
          <aside
            className="ay-sidepanel"
            ref={setSlot}
            aria-label={t('panelLabel')}
          />
        </div>
      </div>
    </Ctx.Provider>
  );
}

/** Botão ▥ do cabeçalho (README §4): mostra/oculta o painel; só aparece se a página tem painel. */
export function PanelToggle() {
  const { t } = useTranslation();
  const { open, toggle, hasPanel } = usePanelCtx();
  if (!hasPanel) return null;
  return (
    <button
      type="button"
      className={`ay-icon-btn ay-panel-toggle${open ? ' on' : ''}`}
      aria-pressed={open}
      aria-label={t(open ? 'panelHide' : 'panelShow')}
      title={t(open ? 'panelHide' : 'panelShow')}
      onClick={toggle}
    >
      <PanelRight size={16} aria-hidden="true" />
    </button>
  );
}

/** Controle imperativo do painel para a página (abrir numa aba ao clicar num cartão). */
export function usePanel() {
  const { open, setOpen, setOpenTransient, restoreOpen, wide, setWide } =
    usePanelCtx();
  return { open, setOpen, setOpenTransient, restoreOpen, wide, setWide };
}

/** Aba atual do painel, lembrada por usuário e por página. */
export function usePanelTab<T extends string>(
  page: string,
  valid: readonly T[],
  fallback: T,
): [T, (tab: T) => void] {
  const { userId } = usePanelCtx();
  const key = panelTabKey(userId, page);
  const [tab, setTabState] = useState<T>(() => {
    const saved = readString(key);
    return (valid as readonly string[]).includes(saved ?? '')
      ? (saved as T)
      : fallback;
  });
  const setTab = useCallback(
    (next: T) => {
      setTabState(next);
      writeString(key, next);
    },
    [key],
  );
  return [tab, setTab];
}

/**
 * Painel direito da página (escolha do usuário): abas em controle segmentado + corpo com rolagem própria.
 * Renderiza no `aside` do shell (empurra o conteúdo; não cobre a lista).
 */
export function SidePanel<T extends string>({
  tabs,
  tab,
  onTab,
  children,
}: {
  tabs: (SegmentItem & { id: T })[];
  tab: T;
  onTab: (tab: T) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { slot, setHasPanel, setOpen } = usePanelCtx();
  useLayoutEffect(() => {
    setHasPanel(true);
    return () => setHasPanel(false);
  }, [setHasPanel]);
  if (!slot) return null;
  return createPortal(
    <div className="ay-panel-in">
      <div className="ay-panel-h">
        <SegmentedControl
          scrollable
          items={tabs}
          value={tab}
          onChange={(id) => onTab(id as T)}
          ariaLabel={t('panelLabel')}
          idPrefix="panel"
        />
        <button
          type="button"
          className="ay-icon-btn"
          aria-label={t('panelHide')}
          onClick={() => setOpen(false)}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div
        className="ay-panel-body"
        role="tabpanel"
        id={`panel-view-${tab}`}
        aria-labelledby={`panel-tab-${tab}`}
        key={tab}
      >
        {children}
      </div>
    </div>,
    slot,
  );
}
