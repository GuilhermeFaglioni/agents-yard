import { type ReactNode, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal';

export type PaletteKind =
  | 'channel'
  | 'agent'
  | 'team'
  | 'task'
  | 'page'
  | 'action'
  | 'message';

export type PaletteItem = {
  id: string;
  kind: PaletteKind;
  label: string;
  hint?: string;
  /** Trecho com o termo (resultado do servidor), mostrado sob o rótulo. */
  snippet?: string;
  /** Palavras extras que a filtragem local considera (não aparecem). */
  keywords?: string;
  href?: string;
  /** Ação rápida: executa no lugar de navegar. */
  run?: () => void;
};

/** Ordem dos grupos na lista (spec R6). */
export const GROUP_ORDER = [
  'actions',
  'channels',
  'agents',
  'teams',
  'tasks',
  'pages',
  'messages',
] as const;
export type PaletteGroup = (typeof GROUP_ORDER)[number];
const GROUP_OF: Record<PaletteKind, PaletteGroup> = {
  action: 'actions',
  channel: 'channels',
  agent: 'agents',
  team: 'teams',
  task: 'tasks',
  page: 'pages',
  message: 'messages',
};

/** Agrupa na ordem fixa, mantendo a ordem de cada grupo; grupos vazios somem. */
export function groupItems(
  items: PaletteItem[],
): { group: PaletteGroup; items: PaletteItem[] }[] {
  return GROUP_ORDER.map((group) => ({
    group,
    items: items.filter((i) => GROUP_OF[i.kind] === group),
  })).filter((g) => g.items.length > 0);
}

export function filterItems(
  items: PaletteItem[],
  query: string,
): PaletteItem[] {
  const q = query.trim().toLowerCase().replace(/^[#@]/, '');
  if (!q) return items;
  return items.filter((i) =>
    `${i.label} ${i.hint ?? ''} ${i.keywords ?? ''}`.toLowerCase().includes(q),
  );
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Envolve cada ocorrência do termo em `<mark>` (sem diferenciar maiúsculas; `#`/`@` iniciais ignorados). */
export function highlight(text: string, query: string): ReactNode {
  const q = query.trim().replace(/^[#@]/, '');
  if (!q) return text;
  const parts = text.split(new RegExp(`(${escapeRegex(q)})`, 'gi'));
  const lower = q.toLowerCase();
  return parts.map((part, i) =>
    part.toLowerCase() === lower ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: partes fixas do mesmo texto
      <mark key={i}>{part}</mark>
    ) : (
      part
    ),
  );
}

/** Enter/clique no ⌘K: agente abre a DM (README, DM com agentes); o resto navega ao href. */
export function goPalette(
  item: PaletteItem,
  go: {
    navigate: (href: string) => void;
    openDm: (target: { kind: 'agent' | 'member'; id: string }) => void;
  },
) {
  if (item.run) item.run();
  else if (item.kind === 'agent') go.openDm({ kind: 'agent', id: item.id });
  else if (item.href) go.navigate(item.href);
}

const ICON: Record<PaletteKind, string> = {
  channel: '#',
  agent: '@',
  team: '◫',
  task: '✓',
  page: '↗',
  action: '›',
  message: '“',
};

/**
 * ⌘K (README §4, GUI-26): ir a qualquer canal, agente, tarefa ou página e executar ações rápidas.
 * Combobox + listbox com grupos; setas navegam entre os grupos, Enter executa, Esc fecha.
 */
export function CommandPalette({
  items,
  onGo,
  onClose,
}: {
  items: PaletteItem[];
  onGo: (item: PaletteItem) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const groups = useMemo(() => groupItems(filterItems(items, query)), [items, query]);
  const shown = groups.flatMap((g) => g.items);
  const index = Math.min(active, Math.max(0, shown.length - 1));
  const optionId = (i: number) => `${listId}-${i}`;
  let flat = -1;
  return (
    <Modal title={t('searchTitle')} onClose={onClose}>
      <input
        className="ay-field"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={shown[index] ? optionId(index) : undefined}
        aria-autocomplete="list"
        aria-label={t('searchTitle')}
        aria-describedby={`${listId}-hint`}
        placeholder={t('searchPlaceholder')}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive(Math.min(index + 1, shown.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive(Math.max(index - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            const it = shown[index];
            if (it) onGo(it);
          }
        }}
      />
      <p className="ay-palette-hint" id={`${listId}-hint`}>
        {t('paletteHint')}
      </p>
      <div className="sr-only" role="status" aria-live="polite">
        {t('paletteCount', { count: shown.length })}
      </div>
      <div
        className="ay-palette"
        id={listId}
        role="listbox"
        aria-label={t('searchTitle')}
      >
        {shown.length === 0 && (
          <div className="ay-palette-empty">{t('searchEmpty')}</div>
        )}
        {groups.map((g) => (
          <div
            key={g.group}
            role="group"
            aria-labelledby={`${listId}-g-${g.group}`}
            className="ay-palette-group"
          >
            <div
              className="ay-palette-label"
              id={`${listId}-g-${g.group}`}
              role="presentation"
            >
              {t(`paletteGroup_${g.group}`)}
            </div>
            {g.items.map((it) => {
              flat += 1;
              const i = flat;
              return (
                <div
                  key={`${it.kind}-${it.id}`}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === index}
                  aria-label={[it.label, it.snippet, it.hint]
                    .filter(Boolean)
                    .join(' — ')}
                  tabIndex={-1}
                  className="ay-palette-item"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => onGo(it)}
                  onKeyDown={(e) => e.key === 'Enter' && onGo(it)}
                >
                  <span className="hash" aria-hidden="true">
                    {ICON[it.kind]}
                  </span>
                  <span className="txt">
                    <span className="lbl">{highlight(it.label, query)}</span>
                    {it.snippet && (
                      <span className="snip">
                        {highlight(it.snippet, query)}
                      </span>
                    )}
                  </span>
                  {it.hint && <small>{highlight(it.hint, query)}</small>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </Modal>
  );
}
