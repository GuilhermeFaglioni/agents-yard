import { type ReactNode, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../ui/Modal';

export type PaletteItem = {
  id: string;
  kind: 'channel' | 'agent' | 'team' | 'task';
  label: string;
  hint?: string;
  href: string;
};

export function filterItems(
  items: PaletteItem[],
  query: string,
): PaletteItem[] {
  const q = query.trim().toLowerCase().replace(/^[#@]/, '');
  if (!q) return items;
  return items.filter((i) =>
    `${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q),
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
  if (item.kind === 'agent') go.openDm({ kind: 'agent', id: item.id });
  else go.navigate(item.href);
}

const ICON = { channel: '#', agent: '@', team: '◫', task: '✓' } as const;

/** ⌘K (README §4): ir a canal, agente ou tarefa. Setas navegam, Enter vai, Esc fecha. */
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
  const shown = useMemo(() => filterItems(items, query), [items, query]);
  const index = Math.min(active, Math.max(0, shown.length - 1));
  return (
    <Modal title={t('searchTitle')} onClose={onClose}>
      <input
        className="ay-field"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={shown[index] ? `${listId}-${index}` : undefined}
        aria-autocomplete="list"
        aria-label={t('searchTitle')}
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
      <div
        className="ay-palette"
        id={listId}
        role="listbox"
        aria-label={t('searchTitle')}
      >
        {shown.length === 0 && (
          <div className="ay-palette-empty">{t('searchEmpty')}</div>
        )}
        {shown.map((it, i) => (
          <div
            key={`${it.kind}-${it.id}`}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === index}
            tabIndex={-1}
            className="ay-palette-item"
            onMouseEnter={() => setActive(i)}
            onClick={() => onGo(it)}
            onKeyDown={(e) => e.key === 'Enter' && onGo(it)}
          >
            <span className="hash" aria-hidden="true">
              {ICON[it.kind]}
            </span>
            <span className="lbl">{it.label}</span>
            {it.hint && <small>{it.hint}</small>}
          </div>
        ))}
      </div>
    </Modal>
  );
}
