import type { TFunction } from 'i18next';
import {
  AlertTriangle,
  Check,
  FileText,
  MessageSquareText,
  Pencil,
  Search,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type FileAction,
  TIMELINE_VISIBLE,
  type TimelineItem,
} from '../chat/timeline';
import { iconFor, StepLabel } from './StepsList';

const FILE_ICON: Record<FileAction, typeof FileText> = {
  read: FileText,
  write: Pencil,
  edit: Pencil,
  search: Search,
};

/** Texto simples do passo: `title` da linha e anúncio do leitor de tela. */
function plainLabel(item: TimelineItem, t: TFunction): string {
  switch (item.kind) {
    case 'command':
      return `$ ${item.command}`;
    case 'file':
      return `${t(`tlFile_${item.action}`)} ${item.path}`;
    case 'tool':
      return `${item.name} ${item.input}`.trim();
    case 'step':
      return item.line.summary;
    case 'error':
      return `${t('tlError')}: ${item.message ?? item.code ?? ''}`;
    case 'text':
      return item.text.length > 80 ? `${item.text.slice(0, 80)}…` : item.text;
  }
}

function iconOf(item: TimelineItem) {
  switch (item.kind) {
    case 'command':
      return Terminal;
    case 'file':
      return FILE_ICON[item.action];
    case 'tool':
      return Wrench;
    case 'step':
      return iconFor(item.line.name);
    case 'error':
      return AlertTriangle;
    case 'text':
      return MessageSquareText;
  }
}

function okOf(item: TimelineItem): boolean | null {
  if (item.kind === 'error') return false;
  if (item.kind === 'step') return item.line.ok;
  if (item.kind === 'text') return true;
  return item.ok;
}

function Row({
  item,
  entering,
  live,
  onOpenChannel,
}: {
  item: TimelineItem;
  entering: boolean;
  live: boolean;
  onOpenChannel?: ((channelId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const Icon = iconOf(item);
  const plain = plainLabel(item, t);
  if (item.kind === 'text')
    return (
      <li
        className={entering ? 'ay-tl-text entering' : 'ay-tl-text'}
        data-kind="text"
      >
        <Icon size={14} aria-hidden="true" />
        <p>{item.text}</p>
      </li>
    );
  const ok = okOf(item);
  const result =
    item.kind === 'command' || item.kind === 'file' || item.kind === 'tool'
      ? item.result
      : null;
  const media = item.kind === 'step' && item.line.kind === 'screenshot';
  const cls = [
    'ay-tl-item',
    ok === false && 'bad',
    media && 'media',
    entering && 'entering',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <li className={cls} data-kind={item.kind} title={media ? undefined : plain}>
      <Icon size={14} aria-hidden="true" />
      <span className="ay-tl-label">
        {item.kind === 'command' ? (
          <code>$ {item.command}</code>
        ) : item.kind === 'file' ? (
          <>
            {t(`tlFile_${item.action}`)} <code>{item.path}</code>
          </>
        ) : item.kind === 'tool' ? (
          <>
            <code>{item.name}</code>
            {item.input && <span className="ay-tl-input"> {item.input}</span>}
          </>
        ) : item.kind === 'error' ? (
          <>
            {item.code && <code>{item.code}</code>} {item.message ?? ''}
          </>
        ) : (
          <StepLabel line={item.line} onOpenChannel={onOpenChannel} />
        )}
      </span>
      {result && (
        <span className="ay-tl-result">
          <span className="sr-only">{t('tlResult')}: </span>
          {result}
        </span>
      )}
      <span className="ay-tl-status">
        {ok === true ? (
          <Check size={14} aria-label={t('stepOk')} />
        ) : ok === false ? (
          <X size={14} aria-label={t('stepFailed')} />
        ) : live ? (
          <span
            className="ay-step-spin"
            role="img"
            aria-label={t('stepRunning')}
          />
        ) : null}
      </span>
    </li>
  );
}

/**
 * GUI-25: linha do tempo do trabalho do agente. Mostra os últimos `TIMELINE_VISIBLE` passos (os
 * anteriores atrás de um botão), cada um numa linha de altura fixa; só o passo mais novo que chegou
 * depois da montagem anima. `live` = run ativa; `edge` = esta é a ponta ao vivo da run (anima, rodapé e
 * anúncio); `collapseWhenDone` fecha em "N passos" quando a run termina (canal).
 */
export function RunTimeline({
  items,
  live,
  edge = true,
  skeleton = false,
  status,
  label,
  collapseWhenDone = false,
  onOpenChannel,
}: {
  items: TimelineItem[];
  live: boolean;
  edge?: boolean | undefined;
  /** Run começando sem nada visível: uma linha de esqueleto no lugar do primeiro passo. */
  skeleton?: boolean | undefined;
  /** Estado da run no rodapé ao vivo (ex.: "Ana está trabalhando…"). */
  status?: string | undefined;
  label?: string | undefined;
  collapseWhenDone?: boolean | undefined;
  onOpenChannel?: ((channelId: string) => void) | undefined;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  // o que já existia na montagem nunca anima (recarga, log, expandir anteriores)
  const initial = useRef<Set<string> | null>(null);
  if (initial.current === null)
    initial.current = new Set(items.map((i) => i.key));
  const atEdge = live && edge;
  const empty = items.length === 0;
  if (empty && !(skeleton && atEdge)) return null;

  if (collapseWhenDone && !live && !open)
    return (
      <div className="ay-tl">
        <button
          type="button"
          className="ay-tl-toggle"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          {t('stepsCount', { count: items.length })}
        </button>
      </div>
    );

  const hidden = expanded ? 0 : Math.max(0, items.length - TIMELINE_VISIBLE);
  const shown = hidden > 0 ? items.slice(hidden) : items;
  const newest = items[items.length - 1];
  const enteringKey =
    atEdge && newest && !initial.current.has(newest.key) ? newest.key : null;
  const earlier = items.length - TIMELINE_VISIBLE;
  const footer = status ?? (empty ? t('timelineStarting') : t('agentRunning'));

  return (
    <div className="ay-tl" aria-busy={empty ? true : undefined}>
      {collapseWhenDone && !live && (
        <button
          type="button"
          className="ay-tl-toggle"
          aria-expanded={true}
          aria-controls={listId}
          onClick={() => setOpen(false)}
        >
          {t('stepsCount', { count: items.length })}
        </button>
      )}
      {earlier > 0 && (
        <button
          type="button"
          className="ay-tl-more"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded
            ? t('timelineHideEarlier')
            : t('timelineShowEarlier', { count: earlier })}
        </button>
      )}
      <ol
        id={listId}
        className="ay-tl-list"
        aria-live="off"
        aria-label={label ?? t('timelineLabel')}
      >
        {shown.map((item) => (
          <Row
            key={item.key}
            item={item}
            entering={item.key === enteringKey}
            live={live}
            onOpenChannel={onOpenChannel}
          />
        ))}
        {empty && (
          <li className="ay-tl-skeleton" aria-hidden="true">
            <span />
            <span />
          </li>
        )}
      </ol>
      {atEdge && (
        <>
          <p className="ay-tl-now" aria-hidden="true">
            <span className="ay-dots">
              <i />
              <i />
              <i />
            </span>
            <span>{footer}</span>
          </p>
          <p className="sr-only" role="status" aria-atomic="true">
            {empty
              ? footer
              : t('timelineNow', {
                  count: items.length,
                  label: newest ? plainLabel(newest, t) : '',
                })}
          </p>
        </>
      )}
    </div>
  );
}
