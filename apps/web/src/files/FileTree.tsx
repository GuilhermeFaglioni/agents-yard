import {
  ChevronRight,
  Download,
  FileText,
  Folder,
  Link,
  LockKeyhole,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChatApi } from '../chat/api';
import type { FileEntry, FileRoot } from '../chat/types';
import { Skeleton } from '../ui/Skeleton';
import { Tag } from '../ui/Tag';
import { isReadOnlyPath, joinPath, parentPath } from './model';
import { useDir } from './useFilesData';

const MAX_ROWS = 200;

export const formatSize = (n: number, lang: string) => {
  const f = (v: number, u: string) =>
    `${new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(v)} ${u}`;
  return n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? f(n / 1024, 'KB')
      : f(n / 1024 / 1024, 'MB');
};
export const formatDate = (iso: string, lang: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : new Intl.DateTimeFormat(lang, {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(d);
};

const icon = (e: FileEntry, ro: boolean) =>
  e.kind === 'directory' ? (
    ro ? (
      <LockKeyhole size={14} aria-hidden="true" />
    ) : (
      <Folder size={14} aria-hidden="true" />
    )
  ) : e.kind === 'symlink' ? (
    <Link size={14} aria-hidden="true" />
  ) : (
    <FileText size={14} aria-hidden="true" />
  );

export type TreeCtx = {
  api: ChatApi;
  orgId: string;
  root: FileRoot;
  expanded: ReadonlySet<string>;
  selDir: string | null;
  selFile: string | null;
  toggleDir: (path: string) => void;
  openItem: (path: string) => void;
  onDownload: (path: string) => void;
  onRename: (path: string) => void;
  onDelete: (path: string, isDir: boolean) => void;
};

function Row({
  ctx,
  entry,
  path,
  depth,
}: {
  ctx: TreeCtx;
  entry: FileEntry;
  path: string;
  depth: number;
}) {
  const { t, i18n } = useTranslation();
  const isDir = entry.kind === 'directory';
  const link = entry.kind === 'symlink';
  const ro = isReadOnlyPath(path);
  const open = isDir && ctx.expanded.has(path);
  const act = () => {
    if (link) return;
    if (isDir) ctx.toggleDir(path);
    else ctx.openItem(path);
  };
  const sel = ctx.selFile === path || (isDir && ctx.selDir === path);
  return (
    <>
      <div
        className={`ay-fs-row${ro ? ' ro' : ''}${sel ? ' sel' : ''}${link ? ' link' : ''}`}
        role="treeitem"
        tabIndex={0}
        aria-level={depth + 1}
        aria-selected={sel}
        aria-expanded={isDir ? open : undefined}
        data-name={entry.name}
        style={{ '--d': depth } as React.CSSProperties}
        onClick={act}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            act();
          } else if (isDir && e.key === 'ArrowRight' && !open)
            ctx.toggleDir(path);
          else if (isDir && e.key === 'ArrowLeft' && open) ctx.toggleDir(path);
        }}
      >
        <span className="ay-fs-name">
          <span className="chev" aria-hidden="true">
            {isDir ? <ChevronRight size={12} aria-hidden="true" /> : null}
          </span>
          <span aria-hidden="true">{icon(entry, ro)}</span>
          <span className="nm">{entry.name}</span>
          {ro && !isReadOnlyPath(parentPath(path)) && (
            <Tag tone="info">{t('filesReadOnly')}</Tag>
          )}
          {link && <Tag tone="info">{t('filesSymlink')}</Tag>}
        </span>
        <span className="sz">
          {entry.kind === 'file' ? formatSize(entry.size, i18n.language) : ''}
        </span>
        <span className="md">
          {formatDate(entry.modifiedAt, i18n.language)}
        </span>
        <span className="ra">
          {!link && !isDir && (
            <button
              type="button"
              className="ay-icon-btn"
              title={t('filesDownload')}
              aria-label={`${t('filesDownload')} ${entry.name}`}
              onClick={(e) => {
                e.stopPropagation();
                ctx.onDownload(path);
              }}
            >
              <Download size={14} aria-hidden="true" />
            </button>
          )}
          {!link && !ro && (
            <>
              <button
                type="button"
                className="ay-icon-btn"
                title={t('filesRename')}
                aria-label={`${t('filesRename')} ${entry.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  ctx.onRename(path);
                }}
              >
                <Pencil size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ay-icon-btn danger"
                title={t('filesDelete')}
                aria-label={`${t('filesDelete')} ${entry.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  ctx.onDelete(path, isDir);
                }}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </>
          )}
        </span>
      </div>
      {open && <DirRows ctx={ctx} path={path} depth={depth + 1} />}
    </>
  );
}

/** Linhas de uma pasta (carrega sob demanda; o cache é invalidado por `file.changed`). */
export function DirRows({
  ctx,
  path,
  depth,
}: {
  ctx: TreeCtx;
  path: string;
  depth: number;
}) {
  const { t } = useTranslation();
  const q = useDir(ctx.api, ctx.orgId, ctx.root, path);
  const style = { '--d': depth } as React.CSSProperties;
  if (q.isLoading)
    return (
      <div className="ay-fs-note" style={style}>
        <Skeleton width={120} height={14} />
      </div>
    );
  if (q.isError)
    return (
      <div className="ay-fs-note err" style={style} role="alert">
        {t('filesFolderLoadFailed')}
      </div>
    );
  const entries = q.data ?? [];
  if (!entries.length && depth > 0)
    return (
      <div className="ay-fs-note" style={style}>
        {t('filesFolderEmpty')}
      </div>
    );
  return (
    <>
      {entries.slice(0, MAX_ROWS).map((e) => (
        <Row
          key={e.name}
          ctx={ctx}
          entry={e}
          path={joinPath(path, e.name)}
          depth={depth}
        />
      ))}
      {entries.length > MAX_ROWS && (
        <div className="ay-fs-note" style={style}>
          {t('filesShowing', { shown: MAX_ROWS, total: entries.length })}
          {isReadOnlyPath(path) ? ` · ${t('filesReadOnly')}` : ''}
        </div>
      )}
    </>
  );
}
