import {
  ArrowUpRight,
  AtSign,
  ChevronRight,
  CircleCheck,
  Hash,
  Quote,
  Users,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SearchResultsDTO } from '../chat/api';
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

/** Resultados do servidor (GUI-26, R8) como itens da paleta. */
export function paletteItemsFromSearch(
  results: SearchResultsDTO,
  ctx: { channelLabel: (channelId: string) => string },
): PaletteItem[] {
  return [
    ...results.agents.map(
      (a): PaletteItem => ({
        id: a.id,
        kind: 'agent',
        label: a.name,
        hint: `@${a.handle}`,
        href: `/agents?tab=agents&id=${a.id}`,
        ...(a.snippet ? { snippet: a.snippet } : {}),
      }),
    ),
    ...results.tasks.map(
      (tk): PaletteItem => ({
        id: tk.id,
        kind: 'task',
        label: tk.title,
        href: `/tasks?task=${tk.id}`,
        ...(tk.snippet ? { snippet: tk.snippet } : {}),
      }),
    ),
    ...results.messages.map(
      (m): PaletteItem => ({
        id: m.id,
        kind: 'message',
        label: m.snippet,
        hint: `${ctx.channelLabel(m.channelId)} · ${m.author.name}`,
        href: `/channels/${m.channelId}`,
      }),
    ),
  ];
}

const keyOf = (i: PaletteItem) => `${i.kind}-${i.id}`;

/** Debounce da busca no servidor (spec: 200 ms). */
export const SEARCH_DELAY_MS = 200;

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

const SHORTCUTS_ID = '__shortcuts';

/** Rótulo da tecla de comando conforme a plataforma (⌘ no Mac, Ctrl nos outros). */
export function modKeyLabel(): string {
  const platform =
    typeof navigator === 'undefined'
      ? ''
      : `${navigator.platform ?? ''} ${navigator.userAgent ?? ''}`;
  return /Mac|iPhone|iPad/.test(platform) ? '⌘' : 'Ctrl';
}

/** Folha de atalhos (R9): os atalhos que existem hoje no app. */
function ShortcutSheet() {
  const { t } = useTranslation();
  const titleId = useId();
  const rows: [string[], string][] = [
    [[modKeyLabel(), 'K'], 'shortcutOpenPalette'],
    [['['], 'shortcutToggleRail'],
    [[t('shortcutKeyUpDown')], 'shortcutMove'],
    [[t('shortcutKeyEnter')], 'shortcutRun'],
    [[t('shortcutKeyEsc')], 'shortcutClose'],
    [['?'], 'shortcutHelp'],
  ];
  return (
    <section aria-labelledby={titleId}>
      <h4 className="ay-palette-label" id={titleId}>
        {t('shortcutsTitle')}
      </h4>
      <dl className="ay-shortcuts">
        {rows.map(([keys, label]) => (
          <div key={label} className="ay-shortcut-row">
            <dt>
              {keys.map((k) => (
                <kbd key={k} className="ay-kbd">
                  {k}
                </kbd>
              ))}
            </dt>
            <dd>{t(label)}</dd>
          </div>
        ))}
      </dl>
      <p className="ay-palette-hint">{t('shortcutsBack')}</p>
    </section>
  );
}

const ICON: Record<PaletteKind, ReactNode> = {
  channel: <Hash size={14} aria-hidden="true" />,
  agent: <AtSign size={14} aria-hidden="true" />,
  team: <Users size={14} aria-hidden="true" />,
  task: <CircleCheck size={14} aria-hidden="true" />,
  page: <ArrowUpRight size={14} aria-hidden="true" />,
  action: <ChevronRight size={14} aria-hidden="true" />,
  message: <Quote size={14} aria-hidden="true" />,
};

/**
 * ⌘K (README §4, GUI-26): ir a qualquer canal, agente, tarefa ou página e executar ações rápidas.
 * Combobox + listbox com grupos; setas navegam entre os grupos, Enter executa, Esc fecha.
 */
export function CommandPalette({
  items,
  onGo,
  onClose,
  onSearch,
  searchDelayMs = SEARCH_DELAY_MS,
}: {
  items: PaletteItem[];
  onGo: (item: PaletteItem) => void;
  onClose: () => void;
  /** Busca global no servidor; chamada com 2+ caracteres depois do debounce. */
  onSearch?: (q: string) => Promise<PaletteItem[]>;
  searchDelayMs?: number;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const term = query.trim();
  const [remote, setRemote] = useState<{
    q: string;
    items: PaletteItem[];
    failed: boolean;
  } | null>(null);
  useEffect(() => {
    if (!onSearch || term.replace(/^[#@]/, '').length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      onSearch(term).then(
        (found) => live && setRemote({ q: term, items: found, failed: false }),
        () => live && setRemote({ q: term, items: [], failed: true }),
      );
    }, searchDelayMs);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [onSearch, term, searchDelayMs]);
  // resposta de outra consulta é descartada (só vale a do termo atual)
  const current = remote && remote.q === term ? remote : null;
  const searching =
    !!onSearch && term.replace(/^[#@]/, '').length >= 2 && !current;
  const showShortcuts = term === '?';
  const groups = useMemo(() => {
    if (term === '?') return [];
    // "Atalhos de teclado" só aparece ao digitar (vazio: a dica abaixo do campo já aponta o `?`)
    const shortcuts: PaletteItem = {
      id: SHORTCUTS_ID,
      kind: 'action',
      label: t('paletteActionShortcuts'),
      keywords: 'atalhos teclado shortcuts keyboard ajuda help',
    };
    const local = [
      ...filterItems([shortcuts], query).filter(() => term !== ''),
      ...filterItems(items, query),
    ];
    const seen = new Set(local.map(keyOf));
    const extra = (current?.items ?? []).filter((i) => !seen.has(keyOf(i)));
    return groupItems([...local, ...extra]);
  }, [items, query, term, current, t]);
  const go = (it: PaletteItem) => {
    if (it.id === SHORTCUTS_ID && it.kind === 'action') {
      setQuery('?');
      setActive(0);
    } else onGo(it);
  };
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
            if (it) go(it);
          }
        }}
      />
      <p className="ay-palette-hint" id={`${listId}-hint`}>
        {t('paletteHint')}
      </p>
      <div className="sr-only" role="status" aria-live="polite">
        {showShortcuts
          ? t('shortcutsTitle')
          : t('paletteCount', { count: shown.length })}
      </div>
      {showShortcuts && <ShortcutSheet />}
      <div
        className="ay-palette"
        id={listId}
        role="listbox"
        aria-label={t('searchTitle')}
      >
        {shown.length === 0 && !searching && !showShortcuts && (
          <div className="ay-palette-empty">{t('searchEmpty')}</div>
        )}
        {groups.map((g) => (
          // biome-ignore lint/a11y/useSemanticElements: grupo de opções dentro de listbox (padrão ARIA); fieldset não cabe aqui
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
                  onClick={() => go(it)}
                  onKeyDown={(e) => e.key === 'Enter' && go(it)}
                >
                  <span className="hash" aria-hidden="true">
                    {ICON[it.kind]}
                  </span>
                  <span className="txt">
                    <span className="lbl ay-palette-lbl">
                      {highlight(it.label, query)}
                    </span>
                    {it.snippet && (
                      <span className="ay-palette-snip">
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
      {searching && (
        <div className="ay-palette-note">{t('paletteSearching')}</div>
      )}
      {current?.failed && (
        <div className="ay-palette-note" role="alert">
          {t('paletteSearchFailed')}
        </div>
      )}
    </Modal>
  );
}
