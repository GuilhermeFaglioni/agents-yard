import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/Button';
import { Dialog } from '../../ui/Dialog';
import { Skeleton } from '../../ui/Skeleton';

/** Largura em que Configurações vira lista de seções → seção em tela cheia (wireframe 08). */
export const SETTINGS_MOBILE_QUERY = '(max-width: 640px)';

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

/** Cabeçalho de seção: h1 + descrição + (no máximo) uma ação primária à direita. */
export function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="ay-set-sh">
      <div>
        <h1>{title}</h1>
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
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="ay-set-srow">
      <div className="l">
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </div>
      <div className="ctl">{children}</div>
    </div>
  );
}

export function OwnerStrip({ text }: { text: string }) {
  return (
    <div className="ay-strip warn ay-set-ownstrip" role="note">
      <span aria-hidden="true">🔒</span>
      <span>{text}</span>
    </div>
  );
}

export function ErrorBar({
  text,
  onRetry,
}: {
  text: string;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="ay-set-errbar" role="alert">
      <span>
        <span aria-hidden="true">⚠ </span>
        {text}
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
  return (
    // biome-ignore lint/a11y/useSemanticElements: linha de tabela em grid com controles aninhados
    <div
      role="listitem"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a linha inteira abre o painel (Enter/Espaço)
      tabIndex={0}
      data-testid={testId}
      className={`ay-set-lr${picked ? ' picked' : ''}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {children}
      <span className="go" aria-hidden="true">
        ›
      </span>
    </div>
  );
}

/** Célula de nome: ícone + título + subtítulo. */
export function NameCell({
  icon,
  title,
  sub,
}: {
  icon: string;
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
  onSave,
  onDiscard,
  onClose,
  danger,
  children,
}: {
  title: string;
  dirty: boolean;
  readOnly?: boolean;
  busy?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
  /** Zona de perigo (sempre no fim do corpo; oculta em somente leitura). */
  danger?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const slot = useContext(PanelSlotContext);
  const [ask, setAsk] = useState(false);
  const requestClose = () => (dirty && !readOnly ? setAsk(true) : onClose());
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !ask) {
      e.stopPropagation();
      requestClose();
    }
  };
  const panel = (
    <aside
      className="ay-set-edit"
      data-testid="edit-panel"
      aria-label={title}
      onKeyDown={onKey}
    >
      <div className="eh">
        <button
          type="button"
          className="ay-icon-btn eback"
          aria-label={t('settingsBack')}
          onClick={requestClose}
        >
          ‹
        </button>
        <b>{title}</b>
        <button
          type="button"
          className="ay-icon-btn eclose"
          aria-label={t('settingsPanelClose')}
          onClick={requestClose}
        >
          ✕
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
              disabled={!dirty}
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
